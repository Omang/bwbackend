const router = require('express').Router();
const Engagement = require('../models/engagement.model');
const Notification = require('../models/notification.model');
const Provider = require('../models/provider.model');
const User = require('../models/user.model');
const Gig = require('../models/gig.model');

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ARRIVAL_THRESHOLD_KM = 0.15; // 150 meters
const MAX_ROUTE_POINTS = 120;

const haversineKm = (lat1, lng1, lat2, lng2) => {
  if ([lat1, lng1, lat2, lng2].some((v) => typeof v !== 'number' || Number.isNaN(v))) return null;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const estimateEtaMinutes = (km) => {
  if (km === null || km === undefined) return null;
  return Math.max(1, Math.round((km / 35) * 60 + 2));
};

const isWithinWorkingHours = (engagement, now = new Date()) => {
  const schedule = engagement.workingSchedule || {};
  const offsetMin = Number.isFinite(schedule.timezoneOffsetMinutes)
    ? schedule.timezoneOffsetMinutes
    : 120;

  const localNow = new Date(now.getTime() + offsetMin * 60000);
  const localDateStr = localNow.toISOString().slice(0, 10);
  const dayName = DAY_NAMES[localNow.getUTCDay()];
  const hh = String(localNow.getUTCHours()).padStart(2, '0');
  const mm = String(localNow.getUTCMinutes()).padStart(2, '0');
  const localTimeStr = `${hh}:${mm}`;

  if (schedule.startDate && localDateStr < schedule.startDate) {
    return { active: false, reason: `Scheduled to start on ${schedule.startDate}` };
  }
  if (schedule.endDate && localDateStr > schedule.endDate) {
    return { active: false, reason: `Scheduled end date (${schedule.endDate}) has passed` };
  }
  if (Array.isArray(schedule.workingDays) && schedule.workingDays.length > 0) {
    if (!schedule.workingDays.includes(dayName)) {
      return {
        active: false,
        reason: `Outside agreed working days (${schedule.workingDays.join(', ')})`
      };
    }
  }

  const startTime = schedule.startTime || '08:00';
  const endTime = schedule.endTime || '17:00';
  let withinTime = false;
  if (startTime <= endTime) {
    withinTime = localTimeStr >= startTime && localTimeStr <= endTime;
  } else {
    // Overnight window
    withinTime = localTimeStr >= startTime || localTimeStr <= endTime;
  }

  if (!withinTime) {
    return {
      active: false,
      reason: `Outside agreed working hours (${startTime} - ${endTime})`
    };
  }

  return {
    active: true,
    reason: `Within agreed working hours (${startTime} - ${endTime})`
  };
};

const computeTrackingState = (engagement) => {
  const hireCoords = engagement.hireLocation?.coordinates;
  const workerCoords = engagement.workerCurrentLocation?.coordinates;
  const hasWorkerCoords = Array.isArray(workerCoords) && workerCoords.length === 2;
  const hasHireCoords = Array.isArray(hireCoords) && hireCoords.length === 2;

  const distanceRemainingKm =
    hasWorkerCoords && hasHireCoords
      ? haversineKm(workerCoords[1], workerCoords[0], hireCoords[1], hireCoords[0])
      : null;
  const etaMinutes = estimateEtaMinutes(distanceRemainingKm);

  if (engagement.workMode === 'remote') {
    return {
      trackingAllowed: false,
      trackingMode: 'remote',
      isWithinWorkingHours: true,
      trackingReason: 'Remote engagement — GPS travel tracking is not required.',
      distanceRemainingKm: null,
      etaMinutes: null
    };
  }

  if (engagement.status === 'completed' || engagement.status === 'cancelled') {
    return {
      trackingAllowed: false,
      trackingMode: 'inactive',
      isWithinWorkingHours: false,
      trackingReason: `Engagement is ${engagement.status}.`,
      distanceRemainingKm,
      etaMinutes
    };
  }

  if (engagement.engagementType === 'once_off') {
    if (engagement.arrivedAtHireLocation || engagement.status === 'in_progress') {
      return {
        trackingAllowed: false,
        trackingMode: 'arrived',
        isWithinWorkingHours: true,
        trackingReason: 'Worker has reached the hire location. Transit tracking ended.',
        distanceRemainingKm: 0,
        etaMinutes: 0
      };
    }
    if (engagement.status === 'en_route') {
      return {
        trackingAllowed: true,
        trackingMode: 'en_route_to_hire',
        isWithinWorkingHours: true,
        trackingReason: 'Once-off job active: tracking worker from current location to hire location.',
        distanceRemainingKm,
        etaMinutes
      };
    }
    return {
      trackingAllowed: false,
      trackingMode: 'inactive',
      isWithinWorkingHours: false,
      trackingReason: 'Tracking begins once both parties agree and the job starts.',
      distanceRemainingKm,
      etaMinutes
    };
  }

  // Ongoing / multi-day scheduled engagement
  if (engagement.status !== 'in_progress') {
    return {
      trackingAllowed: false,
      trackingMode: 'inactive',
      isWithinWorkingHours: false,
      trackingReason: 'Tracking begins once both parties agree and the job is started.',
      distanceRemainingKm,
      etaMinutes
    };
  }

  const scheduleCheck = isWithinWorkingHours(engagement);
  if (!scheduleCheck.active) {
    return {
      trackingAllowed: false,
      trackingMode: 'outside_working_hours',
      isWithinWorkingHours: false,
      trackingReason: scheduleCheck.reason,
      distanceRemainingKm: null,
      etaMinutes: null
    };
  }

  return {
    trackingAllowed: true,
    trackingMode: 'working_hours_active',
    isWithinWorkingHours: true,
    trackingReason: scheduleCheck.reason,
    distanceRemainingKm,
    etaMinutes
  };
};

const serializeEngagementForUser = (engagementDoc, viewerUserId) => {
  const obj = engagementDoc.toObject ? engagementDoc.toObject() : { ...engagementDoc };
  const trackingState = computeTrackingState(obj);
  const isWorkerViewer = viewerUserId && String(obj.workerUserId) === String(viewerUserId);

  // Enforce working-hours / post-arrival privacy for hirer view
  if (!isWorkerViewer && !trackingState.trackingAllowed && obj.engagementType === 'ongoing') {
    delete obj.workerCurrentLocation;
    obj.routeTrail = [];
  }

  return {
    ...obj,
    trackingState
  };
};

const sendInAppAndSimulatedNotification = async ({
  recipientUserId,
  senderUserId,
  senderName,
  engagementId,
  type,
  title,
  message
}) => {
  if (!recipientUserId) return null;
  let recipientEmail = '';
  try {
    const recipient = await User.findById(recipientUserId).select('email');
    recipientEmail = recipient?.email || '';
  } catch (err) {
    // Non-fatal lookup
  }

  const notification = new Notification({
    recipientUserId,
    recipientEmail,
    senderUserId,
    senderName: senderName || 'MotswanaMarket User',
    engagementId,
    type,
    title,
    message,
    channels: {
      inApp: true,
      emailStatus: 'disabled_simulated',
      smsStatus: 'disabled_simulated'
    }
  });
  await notification.save();

  // Simulated SMS/Email notice (external SMS/Email delivery disabled for now)
  console.log(
    `[NOTIFICATION QUEUED - IN-APP DELIVERED | SMS/EMAIL SIMULATED] To: ${recipientEmail || recipientUserId} | Type: ${type} | ${title}: ${message}`
  );
  return notification;
};

const populateEngagement = (query) =>
  query.populate(
    'workerProviderId',
    'name category qualification university location is_available isLiveTracking lastLocationUpdatedAt avatarUrl whatsappNumber hourlyRate rateType'
  );

// 1. Create / Initiate an Engagement (Hirer contacts graduate/talent in-app)
router.route('/').post(async (req, res) => {
  try {
    const {
      hirerUserId,
      hirerEmail,
      hirerName,
      workerProviderId,
      workerUserId,
      gigId,
      title,
      scopeDescription,
      engagementType,
      durationUnit,
      durationValue,
      agreedRate,
      rateType,
      workMode,
      workingSchedule,
      hireLocationName,
      hireLng,
      hireLat,
      termsSummary,
      initialMessage
    } = req.body;

    if (!hirerUserId || !workerProviderId || !title || !scopeDescription) {
      return res.status(400).json({ message: 'hirerUserId, workerProviderId, title, and scopeDescription are required.' });
    }

    const provider = await Provider.findById(workerProviderId);
    if (!provider) {
      return res.status(404).json({ message: 'Selected talent profile not found.' });
    }

    const resolvedWorkerUserId = workerUserId || provider.userId;
    if (!resolvedWorkerUserId) {
      return res.status(400).json({ message: 'Talent profile does not have an associated user account.' });
    }

    const parsedHireLng = Number.isFinite(parseFloat(hireLng)) ? parseFloat(hireLng) : 25.9231;
    const parsedHireLat = Number.isFinite(parseFloat(hireLat)) ? parseFloat(hireLat) : -24.6282;

    const todayStr = new Date().toISOString().slice(0, 10);
    const schedule = {
      startDate: workingSchedule?.startDate || todayStr,
      endDate: workingSchedule?.endDate || '',
      workingDays:
        Array.isArray(workingSchedule?.workingDays) && workingSchedule.workingDays.length > 0
          ? workingSchedule.workingDays
          : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      startTime: workingSchedule?.startTime || '08:00',
      endTime: workingSchedule?.endTime || '17:00',
      timezoneOffsetMinutes: Number.isFinite(Number(workingSchedule?.timezoneOffsetMinutes))
        ? Number(workingSchedule.timezoneOffsetMinutes)
        : 120
    };

    const messages = [];
    const introText =
      (initialMessage && initialMessage.trim()) ||
      `Hi ${provider.name}, I would like to engage you for "${title}". Please review the proposed agreement terms.`;
    messages.push({
      senderUserId: hirerUserId,
      senderRole: 'hirer',
      senderName: hirerName || hirerEmail || 'Hirer',
      text: introText
    });

    const newEngagement = new Engagement({
      hirerUserId,
      hirerEmail: hirerEmail || '',
      hirerName: hirerName || hirerEmail || 'Hirer',
      workerUserId: resolvedWorkerUserId,
      workerProviderId: provider._id,
      workerName: provider.name,
      gigId: gigId || undefined,
      title,
      scopeDescription,
      engagementType: engagementType === 'ongoing' ? 'ongoing' : 'once_off',
      durationUnit: durationUnit || (engagementType === 'ongoing' ? 'days' : 'hours'),
      durationValue: Number(durationValue) || (engagementType === 'ongoing' ? 5 : 4),
      agreedRate: Number(agreedRate) || 0,
      rateType: rateType || 'fixed',
      workMode: workMode || 'onsite',
      workingSchedule: schedule,
      hireLocationName: hireLocationName || (workMode === 'remote' ? 'Remote' : 'Gaborone'),
      hireLocation: {
        type: 'Point',
        coordinates: [parsedHireLng, parsedHireLat]
      },
      workerCurrentLocation: provider.location?.coordinates?.length === 2
        ? { type: 'Point', coordinates: provider.location.coordinates }
        : undefined,
      workerLocationUpdatedAt: provider.lastLocationUpdatedAt || undefined,
      agreement: {
        hirerAgreed: true,
        hirerAgreedAt: new Date(),
        workerAgreed: false,
        proposedBy: 'hirer',
        termsSummary: termsSummary || ''
      },
      status: 'negotiating',
      messages
    });

    const saved = await newEngagement.save();

    // If this engagement is linked to a Piece-Job / Internship post, red-flag/remove it from public face
    // and keep it visible only to engaged users until the owner closes and labels it as done
    if (gigId) {
      const linkedGig = await Gig.findById(gigId);
      if (linkedGig) {
        const workerUidStr = String(resolvedWorkerUserId);
        if (!(linkedGig.engagedUserIds || []).some((id) => String(id) === workerUidStr)) {
          linkedGig.engagedUserIds.push(resolvedWorkerUserId);
        }
        const matchingApp = (linkedGig.applications || []).find(
          (a) => String(a.applicantUserId) === workerUidStr
        );
        if (matchingApp && matchingApp.status !== 'accepted') {
          matchingApp.status = 'accepted';
        }
        linkedGig.isRedFlagged = true;
        linkedGig.redFlagReason = 'Engaged talent assigned — removed from public board';
        if (!['done', 'completed', 'closed'].includes(linkedGig.status)) {
          linkedGig.status = 'engaged_removed';
        }
        await linkedGig.save();
      }
    }

    const populated = await populateEngagement(Engagement.findById(saved._id));

    await sendInAppAndSimulatedNotification({
      recipientUserId: resolvedWorkerUserId,
      senderUserId: hirerUserId,
      senderName: hirerName || 'Client',
      engagementId: saved._id,
      type: 'engagement_request',
      title: `New Hire / Engagement Request: ${title}`,
      message: `${hirerName || 'A client'} sent you an engagement offer (${engagementType === 'ongoing' ? 'Ongoing Scheduled Job' : 'Once-Off Job'}). Open Engagements to chat & review the agreement.`
    });

    res.status(201).json(serializeEngagementForUser(populated, hirerUserId));
  } catch (err) {
    res.status(400).json({ message: 'Error creating engagement: ' + err.message });
  }
});

// 2. Get all engagements for a user (as Hirer or Worker)
router.route('/user/:userId').get(async (req, res) => {
  try {
    const { userId } = req.params;
    const engagements = await populateEngagement(
      Engagement.find({
        $or: [{ hirerUserId: userId }, { workerUserId: userId }]
      }).sort({ updatedAt: -1 })
    );
    res.json(engagements.map((e) => serializeEngagementForUser(e, userId)));
  } catch (err) {
    res.status(400).json({ message: 'Error loading engagements: ' + err.message });
  }
});

// 3. Get single engagement (with optional ?viewerId= for working-hours privacy gating)
router.route('/:id').get(async (req, res) => {
  try {
    const engagement = await populateEngagement(Engagement.findById(req.params.id));
    if (!engagement) return res.status(404).json({ message: 'Engagement not found' });
    res.json(serializeEngagementForUser(engagement, req.query.viewerId));
  } catch (err) {
    res.status(400).json({ message: 'Error loading engagement: ' + err.message });
  }
});

// 4. Send in-built communication message
router.route('/:id/messages').post(async (req, res) => {
  try {
    const { senderUserId, senderName, text } = req.body;
    if (!senderUserId || !text || !text.trim()) {
      return res.status(400).json({ message: 'senderUserId and non-empty message text are required.' });
    }

    const engagement = await Engagement.findById(req.params.id);
    if (!engagement) return res.status(404).json({ message: 'Engagement not found' });

    const isHirer = String(engagement.hirerUserId) === String(senderUserId);
    const isWorker = String(engagement.workerUserId) === String(senderUserId);
    if (!isHirer && !isWorker) {
      return res.status(403).json({ message: 'Only engagement participants can send messages.' });
    }

    const senderRole = isHirer ? 'hirer' : 'worker';
    const resolvedSenderName = senderName || (isHirer ? engagement.hirerName : engagement.workerName);

    engagement.messages.push({
      senderUserId,
      senderRole,
      senderName: resolvedSenderName,
      text: text.trim()
    });
    await engagement.save();

    const recipientUserId = isHirer ? engagement.workerUserId : engagement.hirerUserId;
    await sendInAppAndSimulatedNotification({
      recipientUserId,
      senderUserId,
      senderName: resolvedSenderName,
      engagementId: engagement._id,
      type: 'new_message',
      title: `New message on "${engagement.title}"`,
      message: `${resolvedSenderName}: ${text.trim().slice(0, 140)}`
    });

    const populated = await populateEngagement(Engagement.findById(engagement._id));
    res.json(serializeEngagementForUser(populated, senderUserId));
  } catch (err) {
    res.status(400).json({ message: 'Error sending message: ' + err.message });
  }
});

// 5. Propose / Update Agreement Terms or Confirm Agreement (Both Parties)
router.route('/:id/agreement').patch(async (req, res) => {
  try {
    const {
      userId,
      action, // 'agree' | 'update_terms'
      title,
      scopeDescription,
      engagementType,
      durationUnit,
      durationValue,
      agreedRate,
      rateType,
      workMode,
      workingSchedule,
      hireLocationName,
      hireLng,
      hireLat,
      termsSummary
    } = req.body;

    const engagement = await Engagement.findById(req.params.id);
    if (!engagement) return res.status(404).json({ message: 'Engagement not found' });

    const isHirer = String(engagement.hirerUserId) === String(userId);
    const isWorker = String(engagement.workerUserId) === String(userId);
    if (!isHirer && !isWorker) {
      return res.status(403).json({ message: 'Only the hirer or worker can update or sign this agreement.' });
    }

    const actorName = isHirer ? engagement.hirerName : engagement.workerName;
    const recipientUserId = isHirer ? engagement.workerUserId : engagement.hirerUserId;

    if (action === 'update_terms') {
      if (['completed', 'cancelled'].includes(engagement.status)) {
        return res.status(400).json({ message: 'Cannot edit terms on a completed or cancelled engagement.' });
      }
      if (title !== undefined) engagement.title = title;
      if (scopeDescription !== undefined) engagement.scopeDescription = scopeDescription;
      if (engagementType !== undefined) engagement.engagementType = engagementType;
      if (durationUnit !== undefined) engagement.durationUnit = durationUnit;
      if (durationValue !== undefined) engagement.durationValue = Number(durationValue) || 1;
      if (agreedRate !== undefined) engagement.agreedRate = Number(agreedRate) || 0;
      if (rateType !== undefined) engagement.rateType = rateType;
      if (workMode !== undefined) engagement.workMode = workMode;
      if (hireLocationName !== undefined) engagement.hireLocationName = hireLocationName;
      if (Number.isFinite(parseFloat(hireLng)) && Number.isFinite(parseFloat(hireLat))) {
        engagement.hireLocation = {
          type: 'Point',
          coordinates: [parseFloat(hireLng), parseFloat(hireLat)]
        };
      }
      if (workingSchedule) {
        engagement.workingSchedule = {
          ...(engagement.workingSchedule?.toObject ? engagement.workingSchedule.toObject() : engagement.workingSchedule),
          ...workingSchedule
        };
      }
      if (termsSummary !== undefined) engagement.agreement.termsSummary = termsSummary;

      // Reset the other party's approval whenever terms change so BOTH parties agree on the exact terms
      engagement.agreement.proposedBy = isHirer ? 'hirer' : 'worker';
      if (isHirer) {
        engagement.agreement.hirerAgreed = true;
        engagement.agreement.hirerAgreedAt = new Date();
        engagement.agreement.workerAgreed = false;
        engagement.agreement.workerAgreedAt = undefined;
      } else {
        engagement.agreement.workerAgreed = true;
        engagement.agreement.workerAgreedAt = new Date();
        engagement.agreement.hirerAgreed = false;
        engagement.agreement.hirerAgreedAt = undefined;
      }
      if (engagement.status === 'agreed') {
        engagement.status = 'negotiating';
      }

      engagement.messages.push({
        senderUserId: userId,
        senderRole: 'system',
        senderName: 'System',
        text: `${actorName} updated the agreement terms. Both parties must confirm before starting.`
      });

      await engagement.save();
      await sendInAppAndSimulatedNotification({
        recipientUserId,
        senderUserId: userId,
        senderName: actorName,
        engagementId: engagement._id,
        type: 'agreement_updated',
        title: `Agreement Terms Updated: ${engagement.title}`,
        message: `${actorName} proposed updated terms. Please review and confirm your agreement.`
      });
    } else {
      // Confirm / Agree to current terms
      if (isHirer) {
        engagement.agreement.hirerAgreed = true;
        engagement.agreement.hirerAgreedAt = new Date();
      } else {
        engagement.agreement.workerAgreed = true;
        engagement.agreement.workerAgreedAt = new Date();
      }

      const bothAgreed = Boolean(engagement.agreement.hirerAgreed && engagement.agreement.workerAgreed);
      if (bothAgreed && engagement.status === 'negotiating') {
        engagement.status = 'agreed';
      }

      engagement.messages.push({
        senderUserId: userId,
        senderRole: 'system',
        senderName: 'System',
        text: bothAgreed
          ? `Both parties (${engagement.hirerName} & ${engagement.workerName}) have agreed to the terms! Ready to start the job.`
          : `${actorName} agreed to the terms. Waiting for the other party to confirm.`
      });

      await engagement.save();
      await sendInAppAndSimulatedNotification({
        recipientUserId,
        senderUserId: userId,
        senderName: actorName,
        engagementId: engagement._id,
        type: 'agreement_accepted',
        title: bothAgreed ? `Agreement Finalized: ${engagement.title}` : `Party Agreed: ${engagement.title}`,
        message: bothAgreed
          ? `Both parties have agreed to "${engagement.title}". You can now start the job!`
          : `${actorName} confirmed the agreement terms. Please review and confirm to finalize.`
      });
    }

    const populated = await populateEngagement(Engagement.findById(engagement._id));
    res.json(serializeEngagementForUser(populated, userId));
  } catch (err) {
    res.status(400).json({ message: 'Error updating agreement: ' + err.message });
  }
});

// 6. Start the Job (requires mutual agreement from BOTH parties)
router.route('/:id/start').patch(async (req, res) => {
  try {
    const { userId, lng, lat } = req.body;
    const engagement = await Engagement.findById(req.params.id);
    if (!engagement) return res.status(404).json({ message: 'Engagement not found' });

    const isHirer = String(engagement.hirerUserId) === String(userId);
    const isWorker = String(engagement.workerUserId) === String(userId);
    if (!isHirer && !isWorker) {
      return res.status(403).json({ message: 'Only engagement participants can start the job.' });
    }

    if (!engagement.agreement?.hirerAgreed || !engagement.agreement?.workerAgreed) {
      return res.status(400).json({ message: 'Both hirer and worker must agree to the terms before starting the job.' });
    }

    if (['en_route', 'in_progress', 'completed', 'cancelled'].includes(engagement.status)) {
      return res.status(400).json({ message: `Job cannot be started from status "${engagement.status}".` });
    }

    engagement.startedAt = new Date();
    const provider = await Provider.findById(engagement.workerProviderId);

    const parsedLng = Number.isFinite(parseFloat(lng))
      ? parseFloat(lng)
      : provider?.location?.coordinates?.[0];
    const parsedLat = Number.isFinite(parseFloat(lat))
      ? parseFloat(lat)
      : provider?.location?.coordinates?.[1];

    if (engagement.engagementType === 'once_off' && engagement.workMode !== 'remote') {
      engagement.status = 'en_route';
      engagement.arrivedAtHireLocation = false;
      if (Number.isFinite(parsedLng) && Number.isFinite(parsedLat)) {
        engagement.workerOriginLocation = { type: 'Point', coordinates: [parsedLng, parsedLat] };
        engagement.workerCurrentLocation = { type: 'Point', coordinates: [parsedLng, parsedLat] };
        engagement.workerLocationUpdatedAt = new Date();
        engagement.routeTrail = [{ lat: parsedLat, lng: parsedLng, recordedAt: new Date() }];
      }
      engagement.messages.push({
        senderUserId: userId,
        senderRole: 'system',
        senderName: 'System',
        text: `Once-off job started! Live transit tracking is active from worker's current location until arrival at ${engagement.hireLocationName}.`
      });
    } else {
      engagement.status = 'in_progress';
      if (Number.isFinite(parsedLng) && Number.isFinite(parsedLat)) {
        engagement.workerCurrentLocation = { type: 'Point', coordinates: [parsedLng, parsedLat] };
        engagement.workerLocationUpdatedAt = new Date();
      }
      engagement.messages.push({
        senderUserId: userId,
        senderRole: 'system',
        senderName: 'System',
        text:
          engagement.engagementType === 'ongoing'
            ? `Job started! Worker map tracking is active during agreed working times (${engagement.workingSchedule?.startTime || '08:00'} - ${engagement.workingSchedule?.endTime || '17:00'}), with everyday feedback enabled.`
            : `Remote once-off job is now in progress!`
      });
    }

    await engagement.save();

    const recipientUserId = isHirer ? engagement.workerUserId : engagement.hirerUserId;
    const actorName = isHirer ? engagement.hirerName : engagement.workerName;
    await sendInAppAndSimulatedNotification({
      recipientUserId,
      senderUserId: userId,
      senderName: actorName,
      engagementId: engagement._id,
      type: engagement.status === 'en_route' ? 'worker_en_route' : 'job_started',
      title: engagement.status === 'en_route' ? `Worker En Route: ${engagement.title}` : `Job Started: ${engagement.title}`,
      message:
        engagement.status === 'en_route'
          ? `Once-off job started. Track ${engagement.workerName} on the map until arrival at ${engagement.hireLocationName}.`
          : `${actorName} started "${engagement.title}".`
    });

    const populated = await populateEngagement(Engagement.findById(engagement._id));
    res.json(serializeEngagementForUser(populated, userId));
  } catch (err) {
    res.status(400).json({ message: 'Error starting job: ' + err.message });
  }
});

// 7. Update worker live GPS location during an active engagement
router.route('/:id/location').patch(async (req, res) => {
  try {
    const { userId, lng, lat } = req.body;
    const parsedLng = parseFloat(lng);
    const parsedLat = parseFloat(lat);

    if (!Number.isFinite(parsedLng) || !Number.isFinite(parsedLat)) {
      return res.status(400).json({ message: 'Valid lng and lat coordinates are required.' });
    }

    const engagement = await Engagement.findById(req.params.id);
    if (!engagement) return res.status(404).json({ message: 'Engagement not found' });

    if (userId && String(engagement.workerUserId) !== String(userId)) {
      return res.status(403).json({ message: 'Only the engaged worker can broadcast their GPS location.' });
    }

    if (!['en_route', 'in_progress'].includes(engagement.status)) {
      return res.status(400).json({ message: 'Location updates are only recorded while job is en_route or in_progress.' });
    }

    engagement.workerCurrentLocation = {
      type: 'Point',
      coordinates: [parsedLng, parsedLat]
    };
    engagement.workerLocationUpdatedAt = new Date();

    if (!engagement.workerOriginLocation?.coordinates?.length) {
      engagement.workerOriginLocation = {
        type: 'Point',
        coordinates: [parsedLng, parsedLat]
      };
    }

    engagement.routeTrail.push({ lat: parsedLat, lng: parsedLng, recordedAt: new Date() });
    if (engagement.routeTrail.length > MAX_ROUTE_POINTS) {
      engagement.routeTrail = engagement.routeTrail.slice(-MAX_ROUTE_POINTS);
    }

    // Also keep worker's Provider profile GPS fresh
    await Provider.findByIdAndUpdate(engagement.workerProviderId, {
      location: { type: 'Point', coordinates: [parsedLng, parsedLat] },
      lastLocationUpdatedAt: new Date(),
      isLiveTracking: true
    });

    // Auto-detect arrival at hire location for once-off jobs
    let justArrived = false;
    if (
      engagement.engagementType === 'once_off' &&
      engagement.status === 'en_route' &&
      !engagement.arrivedAtHireLocation &&
      engagement.hireLocation?.coordinates?.length === 2
    ) {
      const [hireLng, hireLat] = engagement.hireLocation.coordinates;
      const distKm = haversineKm(parsedLat, parsedLng, hireLat, hireLng);
      if (distKm !== null && distKm <= ARRIVAL_THRESHOLD_KM) {
        engagement.arrivedAtHireLocation = true;
        engagement.arrivedAt = new Date();
        engagement.status = 'in_progress';
        justArrived = true;
        engagement.messages.push({
          senderUserId: engagement.workerUserId,
          senderRole: 'system',
          senderName: 'System',
          text: `${engagement.workerName} has arrived at the hire location (${engagement.hireLocationName}). Transit tracking is complete.`
        });
      }
    }

    await engagement.save();

    if (justArrived) {
      await sendInAppAndSimulatedNotification({
        recipientUserId: engagement.hirerUserId,
        senderUserId: engagement.workerUserId,
        senderName: engagement.workerName,
        engagementId: engagement._id,
        type: 'worker_arrived',
        title: `Worker Arrived: ${engagement.title}`,
        message: `${engagement.workerName} has reached ${engagement.hireLocationName}.`
      });
    }

    const populated = await populateEngagement(Engagement.findById(engagement._id));
    res.json(serializeEngagementForUser(populated, userId || engagement.workerUserId));
  } catch (err) {
    res.status(400).json({ message: 'Error updating live location: ' + err.message });
  }
});

// 8. Explicitly mark worker arrived at hire location (for once-off jobs)
router.route('/:id/arrive').patch(async (req, res) => {
  try {
    const { userId } = req.body;
    const engagement = await Engagement.findById(req.params.id);
    if (!engagement) return res.status(404).json({ message: 'Engagement not found' });

    const isHirer = String(engagement.hirerUserId) === String(userId);
    const isWorker = String(engagement.workerUserId) === String(userId);
    if (!isHirer && !isWorker) {
      return res.status(403).json({ message: 'Only engagement participants can confirm arrival.' });
    }

    engagement.arrivedAtHireLocation = true;
    engagement.arrivedAt = new Date();
    if (engagement.status === 'en_route') {
      engagement.status = 'in_progress';
    }
    if (engagement.hireLocation?.coordinates?.length === 2) {
      engagement.workerCurrentLocation = {
        type: 'Point',
        coordinates: engagement.hireLocation.coordinates
      };
      engagement.workerLocationUpdatedAt = new Date();
    }

    engagement.messages.push({
      senderUserId: userId,
      senderRole: 'system',
      senderName: 'System',
      text: `Arrival confirmed at ${engagement.hireLocationName}. Transit tracking has stopped.`
    });

    await engagement.save();

    const recipientUserId = isHirer ? engagement.workerUserId : engagement.hirerUserId;
    const actorName = isHirer ? engagement.hirerName : engagement.workerName;
    await sendInAppAndSimulatedNotification({
      recipientUserId,
      senderUserId: userId,
      senderName: actorName,
      engagementId: engagement._id,
      type: 'worker_arrived',
      title: `Arrival Confirmed: ${engagement.title}`,
      message: `${engagement.workerName} reached ${engagement.hireLocationName}.`
    });

    const populated = await populateEngagement(Engagement.findById(engagement._id));
    res.json(serializeEngagementForUser(populated, userId));
  } catch (err) {
    res.status(400).json({ message: 'Error confirming arrival: ' + err.message });
  }
});

// 9. Submit Everyday Feedback (for ongoing jobs, or daily check-in)
router.route('/:id/feedback').post(async (req, res) => {
  try {
    const { userId, authorName, date, rating, statusTag, comment } = req.body;
    if (!userId || !comment || !comment.trim()) {
      return res.status(400).json({ message: 'userId and feedback comment are required.' });
    }

    const engagement = await Engagement.findById(req.params.id);
    if (!engagement) return res.status(404).json({ message: 'Engagement not found' });

    const isHirer = String(engagement.hirerUserId) === String(userId);
    const isWorker = String(engagement.workerUserId) === String(userId);
    if (!isHirer && !isWorker) {
      return res.status(403).json({ message: 'Only engagement participants can submit daily feedback.' });
    }

    const authorRole = isHirer ? 'hirer' : 'worker';
    const resolvedName = authorName || (isHirer ? engagement.hirerName : engagement.workerName);
    const feedbackDate = date || new Date().toISOString().slice(0, 10);

    // Upsert feedback for the same authorRole + date so everyday feedback stays clean per day
    const existingIdx = engagement.dailyFeedback.findIndex(
      (f) => f.date === feedbackDate && f.authorRole === authorRole
    );

    if (existingIdx >= 0) {
      engagement.dailyFeedback[existingIdx].rating = Number(rating) || 5;
      engagement.dailyFeedback[existingIdx].statusTag = statusTag || 'on_track';
      engagement.dailyFeedback[existingIdx].comment = comment.trim();
      engagement.dailyFeedback[existingIdx].updatedAt = new Date();
    } else {
      engagement.dailyFeedback.push({
        date: feedbackDate,
        authorUserId: userId,
        authorRole,
        authorName: resolvedName,
        rating: Number(rating) || 5,
        statusTag: statusTag || 'on_track',
        comment: comment.trim()
      });
    }

    await engagement.save();

    const recipientUserId = isHirer ? engagement.workerUserId : engagement.hirerUserId;
    await sendInAppAndSimulatedNotification({
      recipientUserId,
      senderUserId: userId,
      senderName: resolvedName,
      engagementId: engagement._id,
      type: 'daily_feedback',
      title: `Daily Feedback (${feedbackDate}): ${engagement.title}`,
      message: `${resolvedName} posted feedback for ${feedbackDate}: "${comment.trim().slice(0, 120)}"`
    });

    const populated = await populateEngagement(Engagement.findById(engagement._id));
    res.json(serializeEngagementForUser(populated, userId));
  } catch (err) {
    res.status(400).json({ message: 'Error submitting daily feedback: ' + err.message });
  }
});

// 10. Complete or Cancel Engagement
router.route('/:id/status').patch(async (req, res) => {
  try {
    const { userId, status } = req.body;
    if (!['completed', 'cancelled'].includes(status)) {
      return res.status(400).json({ message: 'Status must be completed or cancelled.' });
    }

    const engagement = await Engagement.findById(req.params.id);
    if (!engagement) return res.status(404).json({ message: 'Engagement not found' });

    const isHirer = String(engagement.hirerUserId) === String(userId);
    const isWorker = String(engagement.workerUserId) === String(userId);
    if (!isHirer && !isWorker) {
      return res.status(403).json({ message: 'Only engagement participants can update status.' });
    }

    const prevStatus = engagement.status;
    engagement.status = status;
    if (status === 'completed') {
      engagement.completedAt = new Date();
    }

    const actorName = isHirer ? engagement.hirerName : engagement.workerName;
    engagement.messages.push({
      senderUserId: userId,
      senderRole: 'system',
      senderName: 'System',
      text: `${actorName} marked this engagement as ${status}.`
    });
    await engagement.save();

    if (prevStatus !== 'completed' && status === 'completed' && engagement.workerProviderId) {
      await Provider.findByIdAndUpdate(engagement.workerProviderId, { $inc: { completedGigs: 1 } });
    }

    const recipientUserId = isHirer ? engagement.workerUserId : engagement.hirerUserId;
    await sendInAppAndSimulatedNotification({
      recipientUserId,
      senderUserId: userId,
      senderName: actorName,
      engagementId: engagement._id,
      type: status === 'completed' ? 'job_completed' : 'job_cancelled',
      title: `Engagement ${status === 'completed' ? 'Completed' : 'Cancelled'}: ${engagement.title}`,
      message: `${actorName} marked "${engagement.title}" as ${status}.`
    });

    const populated = await populateEngagement(Engagement.findById(engagement._id));
    res.json(serializeEngagementForUser(populated, userId));
  } catch (err) {
    res.status(400).json({ message: 'Error updating engagement status: ' + err.message });
  }
});

module.exports = router;
