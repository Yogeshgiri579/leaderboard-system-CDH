const axios = require('axios');
const { BATCH_45_MODULES } = require('../config/badgeConfig');

const OPENAI_MODELS = process.env.OPENAI_MODEL
  ? [process.env.OPENAI_MODEL]
  : ['gpt-4o-mini', 'gpt-4o'];

const OPENAI_RESPONSE_SCHEMA = {
  name: 'post_analysis_batch',
  strict: true,
  schema: {
    type: 'object',
    properties: {
      results: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            index: { type: 'integer' },
            aiRelevanceScore: { type: 'integer' },
            aiReasoning: { type: 'string' },
            matchedModuleIds: {
              type: 'array',
              items: {
                type: 'string',
                enum: BATCH_45_MODULES.map((module) => module.id),
              },
            },
          },
          required: ['index', 'aiRelevanceScore', 'aiReasoning', 'matchedModuleIds'],
          additionalProperties: false,
        },
      },
    },
    required: ['results'],
    additionalProperties: false,
  },
};

/**
 * Checks for variations of Vikas Ratnawat in the text
 */
function checkVikasRatnawatMention(text) {
  if (!text) return false;
  const lower = text.toLowerCase();
  const patterns = [
    'vikas ratnawat',
    'vikasratnawat',
    'vikas_ratnawat',
    'vikas-ratnawat',
    '@vikas',
    'vikas sir',
  ];
  return patterns.some((pat) => lower.includes(pat));
}

/**
 * Checks for CloudDevOpsHub community tags and keywords
 */
function analyzeKeywordsAndContext(text) {
  if (!text) return { detected: [], hasHubTag: false, devOpsTopicScore: 0 };
  const hasHubTag = /#clouddevopshub\b/i.test(text);
  const textWithoutHashtags = text.replace(/#[^\s]+/g, ' ');

  const techKeywords = [
    'kubernetes', 'k8s', 'terraform', 'aws', 'docker', 'devops', 'gitops',
    'argocd', 'ci/cd', 'github actions', 'jenkins', 'prometheus', 'grafana',
    'helm', 'ansible', 'linux', 'cloud architecture', 'iam', 'ec2', 's3',
    'microservices', 'observability', 'opentelemetry', 'golang', 'python', 'bash'
  ];

  const detected = [];
  let topicMatches = 0;

  if (hasHubTag) detected.push('CloudDevOpsHub');

  techKeywords.forEach((kw) => {
    const regex = new RegExp(`\\b${escapeRegExp(kw)}\\b`, 'i');
    if (regex.test(textWithoutHashtags)) {
      detected.push(kw.toUpperCase());
      topicMatches++;
    }
  });

  return {
    detected: Array.from(new Set(detected)),
    hasHubTag,
    devOpsTopicScore: Math.min(100, topicMatches * 20),
  };
}

function getEligibilityFailures(prep) {
  const failures = [];
  if (!prep.hasHubTag) failures.push('missing #CloudDevOpsHub');
  if (!prep.mentionsVikas) failures.push('missing Vikas Ratnawat mention');
  if (prep.devOpsTopicScore < 20) failures.push('no recognized DevOps topic in post text');
  return failures;
}

function getLocalRelevanceScore(prep) {
  let score = 0;
  if (prep.hasHubTag) score += 50;
  if (prep.mentionsVikas) score += 40;
  const topicCount = prep.detected.filter((keyword) => keyword !== 'CloudDevOpsHub').length;
  score += Math.min(25, topicCount * 5);
  if (prep.matchedModuleIds.length > 0) score += 10;
  return Math.min(100, score);
}

function escapeRegExp(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Filter out trailing hashtag walls so generic hashtags don't spam 6-8 modules simultaneously
 */
function stripTrailingHashtagsAndFooters(text) {
  if (!text) return '';
  const lines = text.split('\n');
  const cleanLines = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      cleanLines.push(line);
      continue;
    }
    const words = trimmed.split(/\s+/).filter(Boolean);
    const hashtagWords = words.filter((w) => w.startsWith('#'));
    // If a line is predominantly hashtags (e.g., #DevOps #AWS #Docker #Kubernetes ...)
    if (words.length > 0 && hashtagWords.length / words.length >= 0.6) {
      continue;
    }
    cleanLines.push(line);
  }
  return cleanLines.join('\n');
}

/**
 * Classifies which of the 10 Batch 45 curriculum modules a post matches using unicode normalization & density
 */
function classifyPostModules(rawText, detectedKeywords = []) {
  if (!rawText) return [];
  // Normalize mathematical unicode bold/italic fonts commonly used on LinkedIn
  const text = rawText.normalize('NFKD');
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const titleHeader = lines.slice(0, 3).join(' ');

  // Clean out lines that are just hashtag walls
  const cleanLines = lines.filter((l) => {
    const words = l.split(/\s+/);
    const hashtags = words.filter((w) => w.startsWith('#'));
    return !(words.length > 0 && hashtags.length / words.length >= 0.5);
  });
  const bodyText = cleanLines.join('\n');

  const matched = [];

  BATCH_45_MODULES.forEach((mod) => {
    let isMatch = false;

    // 1. Direct mention in title/heading lines
    const titleHit = mod.keywords.some((kw) =>
      new RegExp(`\\b${escapeRegExp(kw)}\\b`, 'i').test(titleHeader)
    );
    if (titleHit) {
      isMatch = true;
    } else {
      // 2. In body, require at least 2 keyword occurrences to prevent single passing bullet mentions
      let matches = 0;
      mod.keywords.forEach((kw) => {
        const regex = new RegExp(`\\b${escapeRegExp(kw)}\\b`, 'gi');
        const count = (bodyText.match(regex) || []).length;
        matches += count;
      });

      if (matches >= 2) {
        isMatch = true;
      }
    }

    if (isMatch) {
      matched.push(mod.id);
    }
  });

  return matched;
}

function logAnalysisSummary(engine, results, analysisId) {
  const relevantCount = results.filter((result) => result.isRelevant).length;
  console.log(
    `[AI:${analysisId}] ${engine} analysis complete: posts=${results.length}, relevant=${relevantCount}, rejected=${results.length - relevantCount}`
  );

  results.forEach((result, index) => {
    console.log(
      `[AI:${analysisId}] Post ${index + 1}: verdict=${result.isRelevant ? 'VERIFIED' : 'REJECTED'}, score=${result.aiRelevanceScore || 0}, mentorMention=${Boolean(result.mentionsVikasRatnawat)}, modules=${(result.matchedModuleIds || []).join(',') || 'none'}, eligibility=${(result.eligibilityFailures || []).join('; ') || 'passed'}`
    );
  });
}

/**
 * Analyze a single post using OpenAI API if configured or high-fidelity heuristic AI
 */
async function analyzePostWithAI(postText) {
  const [singleResult] = await analyzePostsBatchWithAI([{ postText, likesCount: 0, commentsCount: 0 }]);
  return singleResult;
}

/**
 * Analyze a batch of up to 20 posts with OpenAI ChatGPT models or robust NLP fallback
 */
async function analyzePostsBatchWithAI(rawPosts = []) {
  if (!rawPosts || rawPosts.length === 0) return [];

  const analysisId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const openaiKey = process.env.OPENAI_API_KEY;
  console.log(`[AI:${analysisId}] Analysis started: posts=${rawPosts.length}`);

  // Pre-process all posts with strict local heuristics
  const preProcessed = rawPosts.map((raw, idx) => {
    const text = raw.postText || '';
    const mentionsVikas = checkVikasRatnawatMention(text);
    const { detected, hasHubTag, devOpsTopicScore } = analyzeKeywordsAndContext(text);
    const matchedModuleIds = classifyPostModules(text, detected);
    const prep = {
      index: idx,
      postText: text,
      mentionsVikas,
      detected,
      hasHubTag,
      devOpsTopicScore,
      matchedModuleIds,
    };
    const eligibilityFailures = getEligibilityFailures(prep);

    return {
      ...prep,
      eligibilityFailures,
      isRelevant: eligibilityFailures.length === 0,
    };
  });

  // Eligibility stays deterministic; OpenAI only scores post quality and classifies modules.
  if (openaiKey && openaiKey.trim() !== '') {
    const postsForPrompt = preProcessed.map((p) => ({
      index: p.index,
      content: p.postText.substring(0, 500),
    }));

    const prompt = `You analyze LinkedIn posts for CloudDevOpsHub Batch 45 (Multi-Cloud & DevOps With AI, mentored by Vikas Ratnawat).
Analyze only the supplied text for each of these ${postsForPrompt.length} posts.

For each post determine:
1. aiRelevanceScore: integer from 0 to 100 for the post's technical relevance and substance.
2. aiReasoning: one concise, evidence-based sentence describing the technical concept actually covered.
3. matchedModuleIds: an array containing only modules the post genuinely teaches or demonstrates.
Do not infer content that is not present. Ignore hashtag-only and syllabus-list mentions when assigning modules. Use an empty matchedModuleIds array if no module is clearly demonstrated.
Do not determine eligibility, verification, or points. The application applies fixed eligibility rules separately.
(MOD_01:Foundations&AI, MOD_02:Linux+GCP+Shell, MOD_03:AWS, MOD_04:CICD&Git, MOD_05:Docker&K8s, MOD_06:Terraform&Ansible, MOD_07:Python&Boto3, MOD_08:Azure&GenAI, MOD_09:9RealProjects, MOD_10:Career&Referrals)

POSTS DATA:
${JSON.stringify(postsForPrompt, null, 2)}

Return exactly one result per input post in the results array, preserve its index, and follow the provided JSON schema.`;

    let lastFailure = 'OpenAI returned no message content';

    for (const model of OPENAI_MODELS) {
      let attempt = 0;
      let retryCount = 0;
      while (attempt < 3) {
        attempt++;
        const startedAt = Date.now();
        console.log(`[AI:${analysisId}] OpenAI request started: model=${model}, attempt=${attempt}, posts=${preProcessed.length}`);

        try {
          const response = await axios.post(
            'https://api.openai.com/v1/chat/completions',
            {
              model,
              messages: [
                {
                  role: 'system',
                  content: 'You are a technical content analyzer that outputs strict JSON matching the requested schema.',
                },
                {
                  role: 'user',
                  content: prompt,
                },
              ],
              response_format: {
                type: 'json_schema',
                json_schema: OPENAI_RESPONSE_SCHEMA,
              },
              temperature: 0.2,
              max_tokens: 4096,
            },
            {
              timeout: 30000,
              headers: {
                Authorization: `Bearer ${openaiKey.trim()}`,
                'Content-Type': 'application/json',
              },
            }
          );

          const jsonText = response?.data?.choices?.[0]?.message?.content;
          if (!jsonText) {
            lastFailure = 'OpenAI response contained no message content';
            console.warn(
              `[AI:${analysisId}] OpenAI returned no message content: model=${model}, elapsedMs=${Date.now() - startedAt}`
            );
            break;
          }

          const parsed = JSON.parse(jsonText);
          const parsedArray = Array.isArray(parsed) ? parsed : parsed?.results;
          if (!Array.isArray(parsedArray)) {
            throw new Error('OpenAI response did not contain a results array');
          }

          const results = preProcessed.map((prep) => {
            const aiResult = parsedArray.find((r) => r.index === prep.index) || {};
            const score =
              Number.isFinite(aiResult.aiRelevanceScore) &&
              aiResult.aiRelevanceScore >= 0 &&
              aiResult.aiRelevanceScore <= 100
                ? aiResult.aiRelevanceScore
                : getLocalRelevanceScore(prep);

            const validAiModules = Array.isArray(aiResult.matchedModuleIds)
              ? aiResult.matchedModuleIds.filter((id) => BATCH_45_MODULES.some((m) => m.id === id))
              : [];
            const finalModules = validAiModules.length > 0 ? validAiModules : prep.matchedModuleIds;
            const aiReasoning =
              typeof aiResult.aiReasoning === 'string' && aiResult.aiReasoning.trim()
                ? aiResult.aiReasoning.trim()
                : 'Passed the required hashtag, mentor mention, and DevOps topic checks.';

            return {
              isRelevant: prep.isRelevant,
              mentionsVikasRatnawat: prep.mentionsVikas,
              aiRelevanceScore: score,
              aiReasoning: prep.isRelevant
                ? aiReasoning
                : `Rejected: ${prep.eligibilityFailures.join('; ')}.`,
              aiVerdict: prep.isRelevant ? 'VERIFIED' : 'REJECTED',
              detectedKeywords: prep.detected,
              matchedModuleIds: finalModules,
              eligibilityFailures: prep.eligibilityFailures,
            };
          });

          console.log(
            `[AI:${analysisId}] OpenAI response parsed: model=${model}, elapsedMs=${Date.now() - startedAt}, returned=${parsedArray.length}`
          );
          logAnalysisSummary(`OpenAI (${model})`, results, analysisId);
          return results;
        } catch (mErr) {
          const status = mErr.response?.status;
          const code = mErr.code;
          const message = String(mErr.response?.data?.error?.message || mErr.message || 'Unknown error')
            .replace(/sk-[A-Za-z0-9_-]{10,}/g, '[redacted]')
            .slice(0, 300);
          const retryable =
            [429, 500, 502, 503, 504].includes(status) ||
            ['ECONNRESET', 'ERR_NETWORK'].includes(code);
          const maxRetries = status === 503 ? 2 : 1;

          lastFailure = status ? `HTTP ${status}` : (code || message);
          console.warn(
            `[AI:${analysisId}] OpenAI request failed: model=${model}, attempt=${attempt}, elapsedMs=${Date.now() - startedAt}, status=${status || 'none'}, code=${code || 'none'}, error=${message}`
          );

          if (retryable && retryCount < maxRetries) {
            const retryAfter = mErr.response?.headers?.['retry-after'];
            const retryAfterSeconds = Number(retryAfter);
            const retryAfterDate = Date.parse(retryAfter);
            const retryAfterMs = Number.isFinite(retryAfterSeconds)
              ? retryAfterSeconds * 1000
              : Number.isNaN(retryAfterDate)
                ? 0
                : Math.max(0, retryAfterDate - Date.now());
            const backoffMs = Math.min(8000, 1000 * (2 ** retryCount));
            const delayMs = Math.min(30000, Math.max(backoffMs, retryAfterMs)) + Math.floor(Math.random() * 250);
            retryCount++;
            console.warn(
              `[AI:${analysisId}] Retrying transient OpenAI failure: model=${model}, retry=${retryCount}/${maxRetries}, delayMs=${delayMs}`
            );
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            continue;
          }

          break;
        }
      }
    }

    console.warn(
      `[AI:${analysisId}] OpenAI unavailable; using local heuristic fallback: posts=${preProcessed.length}, lastFailure=${lastFailure}`
    );
  } else {
    console.warn(
      `[AI:${analysisId}] OPENAI_API_KEY is missing; using local heuristic fallback for ${preProcessed.length} posts`
    );
  }

  const ruleBasedResults = preProcessed.map((prep) => {
    const topicKeywords = prep.detected.filter((keyword) => keyword !== 'CloudDevOpsHub');
    const aiReasoning = prep.isRelevant
      ? `Passed required hashtag, mentor mention, and DevOps topic checks: ${topicKeywords.slice(0, 3).join(', ')}.`
      : `Rejected: ${prep.eligibilityFailures.join('; ')}.`;
    return {
      isRelevant: prep.isRelevant,
      mentionsVikasRatnawat: prep.mentionsVikas,
      aiRelevanceScore: getLocalRelevanceScore(prep),
      aiReasoning,
      aiVerdict: prep.isRelevant ? 'VERIFIED' : 'REJECTED',
      detectedKeywords: prep.detected,
      matchedModuleIds: prep.matchedModuleIds,
      eligibilityFailures: prep.eligibilityFailures,
    };
  });

  logAnalysisSummary('Local rule-based', ruleBasedResults, analysisId);
  return ruleBasedResults;
}

module.exports = {
  analyzePostWithAI,
  analyzePostsBatchWithAI,
  checkVikasRatnawatMention,
  classifyPostModules,
};
