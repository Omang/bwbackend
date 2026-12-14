const router = require('express').Router();
const Notification = require('../models/notification.model');

// Get notifications for a user
router.route('/user/:userId').get(async (req, res) => {
  try {
    const notifications = await Notification.find({ recipientUserId: req.params.userId })
      .sort({ createdAt: -1 })
      .limit(50);
    const unreadCount = notifications.filter((n) => !n.isRead).length;
    res.json({ unreadCount, notifications });
  } catch (err) {
    res.status(400).json({ message: 'Error fetching notifications: ' + err.message });
  }
});

// Mark single notification as read
router.route('/:id/read').patch(async (req, res) => {
  try {
    const notification = await Notification.findByIdAndUpdate(
      req.params.id,
      { isRead: true },
      { new: true }
    );
    if (!notification) return res.status(404).json({ message: 'Notification not found' });
    res.json(notification);
  } catch (err) {
    res.status(400).json({ message: 'Error updating notification: ' + err.message });
  }
});

// Mark all notifications for a user as read
router.route('/user/:userId/read-all').patch(async (req, res) => {
  try {
    await Notification.updateMany(
      { recipientUserId: req.params.userId, isRead: false },
      { isRead: true }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ message: 'Error marking notifications as read: ' + err.message });
  }
});

module.exports = router;
