const mongoose = require('mongoose');
const User = require('../models/User');
const Post = require('../models/Post');
const { getDBStatus } = require('../config/db');
const { inMemoryUsers, inMemoryPosts } = require('../utils/seedData');
const { BATCH_45_MODULES } = require('../config/badgeConfig');
const { enqueueProfileSync, getJobStatus, processProfileSync } = require('../services/queueService');
const { getCurrentWeekId, getWeekDateRange, isDateInWeek } = require('../utils/weekUtils');
const { extractLinkedInUsername, canonicalizeLinkedInUrl } = require('../services/apifyScraper');

/**
 * Submit or sync a user's LinkedIn profile via background job queue
 * Rules: Strict single identity and once-per-week submission.
 */
exports.submitUserProfile = async (req, res) => {
  try {
    const { name, linkedinUrl, batch } = req.body;

    if (!name || !linkedinUrl) {
      return res.status(400).json({
        success: false,
        message: 'Please provide both Name and LinkedIn Profile URL.',
      });
    }

    const cleanName = name.trim();
    const cleanBatch = (batch || 'Batch 45').trim();
    const cleanUsername = extractLinkedInUsername(linkedinUrl);

    if (!cleanUsername || cleanUsername.length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid LinkedIn profile URL (e.g., https://www.linkedin.com/in/yourname).',
      });
    }

    const canonicalUrl = canonicalizeLinkedInUrl(linkedinUrl);
    const currentWeekId = getCurrentWeekId();
    const weekInfo = getWeekDateRange(currentWeekId);
    const isDB = getDBStatus();

    // 1. Check if this LinkedIn profile is already registered under a DIFFERENT name
    let existingUser = null;
    if (isDB) {
      existingUser = await User.findOne({
        $or: [
          { linkedinUsername: cleanUsername },
          { linkedinUrl: canonicalUrl },
          { linkedinUrl: linkedinUrl.trim().replace(/\/+$/, '') },
        ],
      });
    } else {
      existingUser = inMemoryUsers.find(
        (u) =>
          (u.linkedinUsername && u.linkedinUsername === cleanUsername) ||
          u.linkedinUrl === canonicalUrl ||
          u.linkedinUrl === linkedinUrl.trim().replace(/\/+$/, '')
      );
    }

    if (existingUser && existingUser.name && existingUser.name.toLowerCase() !== cleanName.toLowerCase()) {
      return res.status(400).json({
        success: false,
        duplicateProfile: true,
        message: `This LinkedIn profile is already registered under "${existingUser.name}". To prevent duplicate rankings, profiles cannot be submitted under multiple names.`,
      });
    }

    // 2. Check if this Name is already registered with a DIFFERENT LinkedIn profile
    const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let existingNameUser = null;
    if (isDB) {
      existingNameUser = await User.findOne({
        name: new RegExp(`^${escapeRegex(cleanName)}$`, 'i'),
      });
    } else {
      existingNameUser = inMemoryUsers.find(
        (u) => u.name && u.name.toLowerCase() === cleanName.toLowerCase()
      );
    }

    if (existingNameUser) {
      const regUser = existingNameUser.linkedinUsername || extractLinkedInUsername(existingNameUser.linkedinUrl);
      if (regUser && regUser !== cleanUsername) {
        return res.status(400).json({
          success: false,
          duplicateName: true,
          message: `A member with the name "${cleanName}" is already registered with a different LinkedIn profile. Duplicate submissions are not permitted.`,
        });
      }
    }

    // 3. Strict weekly submission check: only once per week (bypassed for authenticated admin)
    const isAdminRequest = Boolean(
      process.env.ADMIN_SECRET && req.headers['x-admin-secret'] === process.env.ADMIN_SECRET
    );
    if (
      !isAdminRequest &&
      existingUser &&
      existingUser.currentWeekId === currentWeekId &&
      existingUser.lastWeeklySubmissionAt &&
      isDateInWeek(existingUser.lastWeeklySubmissionAt, currentWeekId)
    ) {
      return res.status(400).json({
        success: false,
        alreadySubmitted: true,
        weekId: currentWeekId,
        message: `You have already submitted your profile for this week (${currentWeekId}). Each member can submit strictly once per week. Your next submission window opens next Monday!`,
      });
    }

    console.log(`📥 Received submission request for: ${cleanName} (${canonicalUrl}) [Handle: ${cleanUsername}, Batch: ${cleanBatch}, Week: ${currentWeekId}]`);

    // Enqueue profile sync in Redis/In-Memory background queue
    const queueResult = await enqueueProfileSync({
      name: cleanName,
      linkedinUrl: canonicalUrl,
      linkedinUsername: cleanUsername,
      batch: cleanBatch,
      weekId: currentWeekId,
    });

    return res.status(202).json({
      success: true,
      queued: true,
      jobId: queueResult.jobId,
      message: 'Profile synchronization queued successfully!',
      statusUrl: `/api/users/job-status/${queueResult.jobId}`,
    });
  } catch (error) {
    console.error('Submission Queue Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to queue profile for sync.',
      error: error.message,
    });
  }
};

/**
 * Poll job status for a queued profile synchronization
 */
exports.checkJobStatus = async (req, res) => {
  try {
    const { jobId } = req.params;
    const status = await getJobStatus(jobId);

    if (!status) {
      return res.status(404).json({
        success: false,
        message: 'Job ID not found or already purged.',
      });
    }

    return res.status(200).json({
      success: true,
      ...status,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Error fetching job status.',
      error: error.message,
    });
  }
};

/**
 * Get the official 10-module catalog for CloudDevOpsHub Batch 45
 */
exports.getBadgesCatalog = async (req, res) => {
  try {
    return res.status(200).json({
      success: true,
      batch: 'Batch 45 - Multi-Cloud & DevOps With AI',
      modules: BATCH_45_MODULES,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Error fetching badges catalog.',
      error: error.message,
    });
  }
};

/**
 * Get all analyzed posts and 10-module badges status for a specific user
 */
exports.getUserPosts = async (req, res) => {
  try {
    const { userId } = req.params;
    const isDB = getDBStatus();

    let user;
    let posts = [];

    if (isDB) {
      if (mongoose.Types.ObjectId.isValid(userId)) {
        user = await User.findById(userId);
      }
      if (!user) {
        user = await User.findOne({ linkedinUrl: decodeURIComponent(userId) });
      }
      if (user) {
        posts = await Post.find({ userId: user._id }).sort({ isRelevant: -1, postedAt: -1 });
      }
    } else {
      user = inMemoryUsers.find((u) => u._id === userId || u.linkedinUrl === decodeURIComponent(userId));
      if (user) {
        posts = inMemoryPosts
          .filter((p) => p.userId === user._id || p.userLinkedinUrl === user.linkedinUrl)
          .sort((a, b) => (b.isRelevant ? 1 : 0) - (a.isRelevant ? 1 : 0));
      }
    }

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // Evaluate full 10-module badges status
    const verifiedPosts = posts.filter((p) => p.isRelevant);
    const { evaluateBatch45Badges } = require('../services/pointsEngine');
    const badgeEvaluation = evaluateBatch45Badges(verifiedPosts, user.tags || []);

    // Merge manually unlocked badges from admin
    const manualIds = new Set((user.unlockedBadges || []).map((b) => b.badgeId));
    const mergedBadges = badgeEvaluation.allBadgesStatus.map((b) =>
      manualIds.has(b.id) ? { ...b, unlocked: true, adminUnlocked: true } : b
    );
    const mergedUnlocked = mergedBadges.filter((b) => b.unlocked);

    return res.status(200).json({
      success: true,
      user,
      posts,
      badges: mergedBadges,
      unlockedBadges: mergedUnlocked,
      unlockedCount: mergedUnlocked.length,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Error fetching user posts',
      error: error.message,
    });
  }
};

/**
 * Admin-only: Resync an existing user's profile by userId (bypasses weekly cooldown)
 */
exports.resyncUserById = async (req, res) => {
  try {
    const { userId } = req.params;
    const isDB = getDBStatus();

    let user = null;
    if (isDB) {
      if (mongoose.Types.ObjectId.isValid(userId)) {
        user = await User.findById(userId);
      }
      if (!user) {
        user = await User.findOne({ linkedinUrl: decodeURIComponent(userId) });
      }
    } else {
      user = inMemoryUsers.find(
        (u) => u._id === userId || u.linkedinUrl === decodeURIComponent(userId)
      );
    }

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const canonicalUrl = canonicalizeLinkedInUrl(user.linkedinUrl);
    const cleanUsername = user.linkedinUsername || extractLinkedInUsername(canonicalUrl);
    const currentWeekId = getCurrentWeekId();

    const queueResult = await enqueueProfileSync({
      name: user.name,
      linkedinUrl: canonicalUrl,
      linkedinUsername: cleanUsername,
      batch: user.batch || 'Batch 45',
      weekId: currentWeekId,
    });

    return res.status(202).json({
      success: true,
      queued: true,
      jobId: queueResult.jobId,
      message: `Resync queued for ${user.name}!`,
    });
  } catch (error) {
    console.error('Admin Resync Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to queue user resync.',
      error: error.message,
    });
  }
};

/**
 * Admin-only: Update a user's details (name, batch, linkedinUrl, points, badges/tags)
 */
exports.updateUserById = async (req, res) => {
  try {
    const { userId } = req.params;
    const { name, batch, linkedinUrl, totalPoints, weeklyPoints, tags, unlockedBadgeIds } = req.body;
    const isDB = getDBStatus();

    const updates = {};
    if (name !== undefined) updates.name = name.trim();
    if (batch !== undefined) updates.batch = batch.trim();
    if (linkedinUrl !== undefined && linkedinUrl.trim()) {
      updates.linkedinUrl = canonicalizeLinkedInUrl(linkedinUrl.trim());
      updates.linkedinUsername = extractLinkedInUsername(updates.linkedinUrl);
    }
    if (totalPoints !== undefined) updates.totalPoints = Number(totalPoints) || 0;
    if (weeklyPoints !== undefined) updates.weeklyPoints = Number(weeklyPoints) || 0;
    if (Array.isArray(tags)) updates.tags = tags;
    if (Array.isArray(unlockedBadgeIds)) {
      updates.unlockedBadges = unlockedBadgeIds
        .map((id) => BATCH_45_MODULES.find((m) => m.id === id))
        .filter(Boolean)
        .map((m) => ({
          badgeId: m.id,
          code: m.code,
          title: m.title,
          subtitle: m.subtitle,
          color: m.color,
          unlockedAt: new Date(),
        }));
    }

    let user = null;
    if (isDB) {
      if (mongoose.Types.ObjectId.isValid(userId)) {
        user = await User.findByIdAndUpdate(userId, { $set: updates }, { new: true });
      }
      if (!user) {
        user = await User.findOneAndUpdate(
          { linkedinUrl: decodeURIComponent(userId) },
          { $set: updates },
          { new: true }
        );
      }
    } else {
      user = inMemoryUsers.find(
        (u) => u._id === userId || u.linkedinUrl === decodeURIComponent(userId)
      );
      if (user) {
        Object.assign(user, updates);
      }
    }

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    return res.status(200).json({ success: true, user, message: 'User updated successfully.' });
  } catch (error) {
    console.error('Admin Update User Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update user.',
      error: error.message,
    });
  }
};

/**
 * Admin-only: Delete a user and their posts
 */
exports.deleteUserById = async (req, res) => {
  try {
    const { userId } = req.params;
    const isDB = getDBStatus();

    let user = null;
    if (isDB) {
      if (mongoose.Types.ObjectId.isValid(userId)) {
        user = await User.findByIdAndDelete(userId);
      }
      if (!user) {
        user = await User.findOneAndDelete({ linkedinUrl: decodeURIComponent(userId) });
      }
      if (user) {
        await Post.deleteMany({ userId: user._id });
      }
    } else {
      const idx = inMemoryUsers.findIndex(
        (u) => u._id === userId || u.linkedinUrl === decodeURIComponent(userId)
      );
      if (idx !== -1) {
        user = inMemoryUsers.splice(idx, 1)[0];
        for (let i = inMemoryPosts.length - 1; i >= 0; i--) {
          if (inMemoryPosts[i].userId === user._id || inMemoryPosts[i].userLinkedinUrl === user.linkedinUrl) {
            inMemoryPosts.splice(i, 1);
          }
        }
      }
    }

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    return res.status(200).json({ success: true, message: `Deleted ${user.name} successfully.` });
  } catch (error) {
    console.error('Admin Delete User Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete user.',
      error: error.message,
    });
  }
};


