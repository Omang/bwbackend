const mongoose = require('mongoose');

const applicationSchema = new mongoose.Schema({
  applicantUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  applicantProviderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider' },
  applicantName: { type: String, required: true },
  applicantQualification: { type: String, default: '' },
  applicantWhatsapp: { type: String, default: '' },
  proposedBudget: { type: Number, default: 0 },
  estimatedTime: { type: String, default: '' },
  pitch: { type: String, required: true },
  status: {
    type: String,
    enum: ['pending', 'shortlisted', 'accepted', 'declined'],
    default: 'pending'
  },
  appliedAt: { type: Date, default: Date.now }
});

const gigSchema = new mongoose.Schema({
  posterId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  posterEmail: { type: String, default: '' },
  posterName: { type: String, required: true },
  posterContact: { type: String, default: '' },
  title: { type: String, required: true },
  category: { type: String, required: true },
  description: { type: String, required: true },
  gigType: {
    type: String,
    enum: ['piece_job', 'micro_internship', 'short_term', 'weekend_gig'],
    default: 'piece_job'
  },
  targetTalent: {
    type: String,
    enum: ['any', 'graduate', 'postgraduate', 'engineer', 'builder'],
    default: 'any'
  },
  budget: { type: Number, default: 0 },
  budgetType: {
    type: String,
    enum: ['fixed', 'hourly', 'daily', 'negotiable'],
    default: 'fixed'
  },
  duration: { type: String, default: '1-3 Days' },
  workMode: {
    type: String,
    enum: ['onsite', 'remote', 'hybrid'],
    default: 'onsite'
  },
  locationName: { type: String, default: 'Gaborone' },
  skillsRequired: [{ type: String }],
  isTryBeforeHire: { type: Boolean, default: false },
  status: {
    type: String,
    enum: ['open', 'filled', 'in_progress', 'completed', 'closed'],
    default: 'open'
  },
  views: { type: Number, default: 0 },
  applications: [applicationSchema],
  location: {
    type: {
      type: String,
      enum: ['Point'],
      default: 'Point'
    },
    coordinates: {
      type: [Number], // [longitude, latitude]
      default: [25.9231, -24.6282]
    }
  },
  posterLocationUpdatedAt: { type: Date, default: Date.now }
}, { timestamps: true });

gigSchema.index({ location: '2dsphere' });

module.exports = mongoose.model('Gig', gigSchema);
