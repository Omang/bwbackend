const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
  recipientUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  recipientEmail: { type: String, default: '' },
  senderUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  senderName: { type: String, default: '' },
  engagementId: { type: mongoose.Schema.Types.ObjectId, ref: 'Engagement' },
  type: {
    type: String,
    enum: [
      'engagement_request',
      'new_message',
      'agreement_updated',
      'agreement_accepted',
      'job_started',
      'worker_en_route',
      'worker_arrived',
      'daily_feedback',
      'job_completed',
      'job_cancelled'
    ],
    required: true
  },
  title: { type: String, required: true },
  message: { type: String, required: true },
  channels: {
    inApp: { type: Boolean, default: true },
    emailStatus: { type: String, default: 'disabled_simulated' },
    smsStatus: { type: String, default: 'disabled_simulated' }
  },
  isRead: { type: Boolean, default: false }
}, { timestamps: true });

notificationSchema.index({ recipientUserId: 1, createdAt: -1 });

module.exports = mongoose.model('Notification', notificationSchema);
