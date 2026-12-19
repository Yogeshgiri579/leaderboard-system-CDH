const express = require('express');
const router = express.Router();
const adminAuth = require('../middleware/adminAuth');
const {
  submitUserProfile,
  getUserPosts,
  checkJobStatus,
  getBadgesCatalog,
  resyncUserById,
  updateUserById,
  deleteUserById,
} = require('../controllers/userController');

// Verify admin secret
router.get('/admin/verify', adminAuth, (req, res) => {
  res.status(200).json({ success: true, message: 'Admin authenticated.' });
});

// Admin-only: Resync, Update, Delete user by ID
router.post('/:userId/resync', adminAuth, resyncUserById);
router.put('/:userId', adminAuth, updateUserById);
router.delete('/:userId', adminAuth, deleteUserById);

// Submit or sync profile (asynchronous queue)
router.post('/submit', submitUserProfile);

// Check job status in background queue
router.get('/job-status/:jobId', checkJobStatus);

// Get official Batch 45 10-module badges catalog
router.get('/badges/catalog', getBadgesCatalog);

// Get posts and unlocked badges for a user
router.get('/:userId/posts', getUserPosts);

module.exports = router;

