const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema({
  senderUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  senderRole: { type: String, enum: ['hirer', 'worker', 'system'], default: 'hirer' },
  senderName: { type: String, default: '' },
  text: { type: String, required: true },
  sentAt: { type: Date, default: Date.now }
});

const dailyFeedbackSchema = new mongoose.Schema({
  date: { type: String, required: true }, // YYYY-MM-DD
  authorUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  authorRole: { type: String, enum: ['hirer', 'worker'], default: 'hirer' },
  authorName: { type: String, default: '' },
  rating: { type: Number, min: 1, max: 5, default: 5 },
  statusTag: {
    type: String,
    enum: ['on_track', 'great_progress', 'needs_attention', 'completed_day'],
    default: 'on_track'
  },
  comment: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

const routePointSchema = new mongoose.Schema({
  lat: { type: Number, required: true },
  lng: { type: Number, required: true },
  recordedAt: { type: Date, default: Date.now }
}, { _id: false });

const engagementSchema = new mongoose.Schema({
  hirerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  hirerEmail: { type: String, default: '' },
  hirerName: { type: String, required: true },

  workerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  workerProviderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Provider', required: true },
  workerName: { type: String, required: true },

  gigId: { type: mongoose.Schema.Types.ObjectId, ref: 'Gig' },

  title: { type: String, required: true },
  scopeDescription: { type: String, required: true },

  // 'once_off': hours/1-day job, track worker from current location till reaching hire location
  // 'ongoing': multi-day/scheduled job, track worker during agreed working times + everyday feedback
  engagementType: {
    type: String,
    enum: ['once_off', 'ongoing'],
    default: 'once_off'
  },
  durationUnit: {
    type: String,
    enum: ['hours', 'day', 'days', 'weeks', 'months'],
    default: 'hours'
  },
  durationValue: { type: Number, default: 4 },
  agreedRate: { type: Number, default: 0 },
  rateType: {
    type: String,
    enum: ['fixed', 'hourly', 'daily', 'negotiable'],
    default: 'fixed'
  },
  workMode: {
    type: String,
    enum: ['onsite', 'remote', 'hybrid'],
    default: 'onsite'
  },

  workingSchedule: {
    startDate: { type: String, default: '' }, // YYYY-MM-DD
    endDate: { type: String, default: '' },   // YYYY-MM-DD
    workingDays: {
      type: [String],
      default: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
    },
    startTime: { type: String, default: '08:00' }, // HH:mm
    endTime: { type: String, default: '17:00' },   // HH:mm
    timezoneOffsetMinutes: { type: Number, default: 120 } // Default CAT (UTC+2)
  },

  hireLocationName: { type: String, default: 'Gaborone' },
  hireLocation: {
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

  workerOriginLocation: {
    type: {
      type: String,
      enum: ['Point'],
      default: 'Point'
    },
    coordinates: {
      type: [Number], // [longitude, latitude]
      default: undefined
    }
  },
  workerCurrentLocation: {
    type: {
      type: String,
      enum: ['Point'],
      default: 'Point'
    },
    coordinates: {
      type: [Number], // [longitude, latitude]
      default: undefined
    }
  },
  workerLocationUpdatedAt: { type: Date },
  routeTrail: [routePointSchema],

  arrivedAtHireLocation: { type: Boolean, default: false },
  arrivedAt: { type: Date },

  agreement: {
    hirerAgreed: { type: Boolean, default: false },
    hirerAgreedAt: { type: Date },
    workerAgreed: { type: Boolean, default: false },
    workerAgreedAt: { type: Date },
    proposedBy: { type: String, enum: ['hirer', 'worker'], default: 'hirer' },
    termsSummary: { type: String, default: '' }
  },

  status: {
    type: String,
    enum: ['negotiating', 'agreed', 'en_route', 'in_progress', 'completed', 'cancelled'],
    default: 'negotiating'
  },
  startedAt: { type: Date },
  completedAt: { type: Date },

  messages: [messageSchema],
  dailyFeedback: [dailyFeedbackSchema]
}, { timestamps: true });

engagementSchema.index({ hirerUserId: 1, updatedAt: -1 });
engagementSchema.index({ workerUserId: 1, updatedAt: -1 });

module.exports = mongoose.model('Engagement', engagementSchema);
