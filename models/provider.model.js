const mongoose = require('mongoose');

const providerSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  name: { type: String, required: true },
  category: { type: String, required: true },
  talentType: {
    type: String,
    enum: ['graduate', 'postgraduate', 'engineer', 'builder', 'tradesperson', 'other'],
    default: 'graduate'
  },
  university: { type: String, default: '' },
  qualification: { type: String, default: '' },
  graduationYear: { type: String, default: '' },
  skills: [{ type: String }],
  hourlyRate: { type: Number, default: 0 },
  rateType: {
    type: String,
    enum: ['hourly', 'daily', 'fixed', 'negotiable'],
    default: 'negotiable'
  },
  availabilityMode: {
    type: String,
    enum: ['immediate', 'weekends', 'short_term', 'remote_only'],
    default: 'immediate'
  },
  workPreference: {
    type: String,
    enum: ['onsite', 'remote', 'hybrid'],
    default: 'hybrid'
  },
  description: { type: String },
  avatarUrl: { type: String }, // Can store base64 image or a URL link
  whatsappNumber: { type: String }, // e.g. "26770000000"
  facebookLink: { type: String },
  capstoneProjects: [{
    title: String,
    summary: String,
    tools: String,
    link: String
  }],
  servicePackages: [{
    title: String,
    price: Number,
    turnaround: String,
    description: String
  }],
  is_available: { type: Boolean, default: true },
  isLiveTracking: { type: Boolean, default: false },
  lastLocationUpdatedAt: { type: Date, default: Date.now },
  views: { type: Number, default: 0 },
  completedGigs: { type: Number, default: 0 },
  recommendations: [{
    reviewerName: String,
    rating: Number,
    text: String,
    date: { type: Date, default: Date.now }
  }],
  location: {
    type: {
      type: String,
      enum: ['Point'],
      required: true
    },
    coordinates: {
      type: [Number], // [longitude, latitude]
      required: true
    }
  }
}, { timestamps: true });

// Create a 2dsphere index for Geospatial Lookup Infrastructure
providerSchema.index({ location: '2dsphere' });

module.exports = mongoose.model('Provider', providerSchema);
