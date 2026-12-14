const router = require('express').Router();
const Gig = require('../models/gig.model');
const Provider = require('../models/provider.model');

const parseSkills = (skills) => {
  if (Array.isArray(skills)) {
    return skills.map((s) => String(s).trim()).filter(Boolean);
  }
  if (typeof skills === 'string') {
    return skills.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return [];
};

// Automatically remove & archive open posts whose deadline/expiry date has been reached
const archiveExpiredGigs = async () => {
  const now = new Date();
  await Gig.updateMany(
    {
      status: 'open',
      isRedFlagged: { $ne: true },
      expiresAt: { $lte: now }
    },
    {
      $set: {
        status: 'expired_archived',
        isArchived: true,
        archivedAt: now
      }
    }
  );
};

// Browse open piece jobs & micro-internships (strictly exclude red-flagged/engaged, expired, archived, filled, done, or closed jobs)
router.route('/').get(async (req, res) => {
  try {
    await archiveExpiredGigs();
    const { keyword, category, gigType, targetTalent, workMode, lng, lat, distance } = req.query;

    const now = new Date();
    const query = {
      status: 'open',
      isRedFlagged: { $ne: true },
      isArchived: { $ne: true },
      'applications.status': { $ne: 'accepted' },
      $and: [
        {
          $or: [
            { expiresAt: { $gt: now } },
            { expiresAt: { $exists: false } },
            { expiresAt: null }
          ]
        }
      ]
    };

    if (category && category !== 'all') {
      query.category = category;
    }

    if (gigType && gigType !== 'all') {
      query.gigType = gigType;
    }

    if (targetTalent && targetTalent !== 'all') {
      query.targetTalent = { $in: [targetTalent, 'any'] };
    }

    if (workMode && workMode !== 'all') {
      query.workMode = workMode;
    }

    if (keyword) {
      query.$and.push({
        $or: [
          { title: { $regex: keyword, $options: 'i' } },
          { category: { $regex: keyword, $options: 'i' } },
          { description: { $regex: keyword, $options: 'i' } },
          { locationName: { $regex: keyword, $options: 'i' } },
          { skillsRequired: { $elemMatch: { $regex: keyword, $options: 'i' } } }
        ]
      });
    }

    if (lng && lat && distance && parseInt(distance, 10) > 0) {
      query.location = {
        $near: {
          $geometry: {
            type: 'Point',
            coordinates: [parseFloat(lng), parseFloat(lat)]
          },
          $maxDistance: parseInt(distance, 10)
        }
      };
    }

    let gigsQuery = Gig.find(query);
    if (!(lng && lat && distance && parseInt(distance, 10) > 0)) {
      gigsQuery = gigsQuery.sort({ createdAt: -1 });
    }
    const gigs = await gigsQuery;
    res.json(gigs);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// Post a new piece job / short-term gig
router.route('/add').post(async (req, res) => {
  try {
    const {
      posterId, posterEmail, posterName, posterContact,
      title, category, description, gigType, targetTalent,
      budget, budgetType, duration, workMode, locationName,
      skillsRequired, isTryBeforeHire, expiresAt, lng, lat
    } = req.body;

    const parsedLng = Number.isFinite(parseFloat(lng)) ? parseFloat(lng) : 25.9231;
    const parsedLat = Number.isFinite(parseFloat(lat)) ? parseFloat(lat) : -24.6282;

    let parsedExpiresAt = expiresAt ? new Date(expiresAt) : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    if (Number.isNaN(parsedExpiresAt.getTime())) {
      return res.status(400).json({ message: 'Please provide a valid deadline / expiry date.' });
    }
    // If date-only string (YYYY-MM-DD), set deadline to end of that day (23:59:59)
    if (typeof expiresAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(expiresAt.trim())) {
      parsedExpiresAt = new Date(`${expiresAt.trim()}T23:59:59.999`);
    }
    if (parsedExpiresAt <= new Date()) {
      return res.status(400).json({ message: 'Deadline / expiry date must be in the future.' });
    }

    const newGig = new Gig({
      posterId,
      posterEmail: posterEmail || '',
      posterName: posterName || 'Client',
      posterContact: posterContact || '',
      title,
      category,
      description,
      gigType: gigType || 'piece_job',
      targetTalent: targetTalent || 'any',
      budget: Number(budget) || 0,
      budgetType: budgetType || 'fixed',
      duration: duration || '1-3 Days',
      workMode: workMode || 'onsite',
      locationName: locationName || (workMode === 'remote' ? 'Remote / Anywhere' : 'Gaborone'),
      skillsRequired: parseSkills(skillsRequired),
      isTryBeforeHire: Boolean(isTryBeforeHire),
      expiresAt: parsedExpiresAt,
      location: {
        type: 'Point',
        coordinates: [parsedLng, parsedLat]
      }
    });

    const saved = await newGig.save();
    res.status(201).json(saved);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// Get piece jobs posted by a user (auto-archives expired posts first; populate live applicant provider locations)
router.route('/user/:userId').get(async (req, res) => {
  try {
    await archiveExpiredGigs();
    const gigs = await Gig.find({ posterId: req.params.userId })
      .populate('applications.applicantProviderId', 'userId name category qualification university location is_available isLiveTracking lastLocationUpdatedAt avatarUrl whatsappNumber hourlyRate rateType')
      .populate('engagedUserIds', 'email')
      .sort({ createdAt: -1 });
    res.json(gigs);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// Update job provider's current/active GPS location on a posted gig
router.route('/:id/location').patch(async (req, res) => {
  try {
    const { lng, lat } = req.body;
    const parsedLng = parseFloat(lng);
    const parsedLat = parseFloat(lat);

    if (!Number.isFinite(parsedLng) || !Number.isFinite(parsedLat)) {
      return res.status(400).json({ message: 'Valid lng and lat coordinates are required.' });
    }

    const gig = await Gig.findByIdAndUpdate(
      req.params.id,
      {
        location: {
          type: 'Point',
          coordinates: [parsedLng, parsedLat]
        },
        posterLocationUpdatedAt: new Date()
      },
      { new: true }
    ).populate('applications.applicantProviderId', 'userId name category qualification university location is_available isLiveTracking lastLocationUpdatedAt avatarUrl whatsappNumber hourlyRate rateType');

    if (!gig) return res.status(404).json('Piece job not found');
    res.json(gig);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// Get piece jobs applied to or engaged on by a user
// Engaged (red-flagged/removed) posts remain visible ONLY to engaged users until owner closes and labels as done
router.route('/applied/:userId').get(async (req, res) => {
  try {
    await archiveExpiredGigs();
    const { userId } = req.params;
    const gigs = await Gig.find({
      $or: [
        { 'applications.applicantUserId': userId },
        { engagedUserIds: userId }
      ]
    }).sort({ createdAt: -1 });

    const visibleGigs = gigs.filter((gig) => {
      const isEngaged =
        (gig.engagedUserIds || []).some((id) => String(id) === String(userId)) ||
        (gig.applications || []).some(
          (a) => String(a.applicantUserId) === String(userId) && a.status === 'accepted'
        );

      if (gig.isRedFlagged || gig.status === 'engaged_removed') {
        if (!isEngaged) return false;
        if (['done', 'completed', 'closed'].includes(gig.status)) return false;
        return true;
      }

      if (['done', 'completed'].includes(gig.status) && isEngaged) {
        return false;
      }

      return true;
    });

    res.json(visibleGigs);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// Get single gig and increment views (enforces red-flag / engaged-only & expiry rules)
router.route('/:id').get(async (req, res) => {
  try {
    await archiveExpiredGigs();
    const { viewerId } = req.query;
    const existing = await Gig.findById(req.params.id);
    if (!existing) return res.status(404).json('Piece job not found');

    const isOwner = viewerId && String(existing.posterId) === String(viewerId);
    const isEngaged =
      viewerId &&
      ((existing.engagedUserIds || []).some((id) => String(id) === String(viewerId)) ||
        (existing.applications || []).some(
          (a) => String(a.applicantUserId) === String(viewerId) && a.status === 'accepted'
        ));

    if (existing.isRedFlagged || existing.status === 'engaged_removed') {
      const closedDone = ['done', 'completed', 'closed'].includes(existing.status);
      if (!isOwner && !(isEngaged && !closedDone)) {
        return res.status(403).json({
          message: 'This piece job is red-flagged/removed from public view and only visible to engaged users until marked done.'
        });
      }
    }

    if ((existing.isArchived || existing.status === 'expired_archived') && !isOwner) {
      return res.status(410).json({
        message: 'This piece job deadline has expired and it has been archived by the owner.'
      });
    }

    const gig = await Gig.findByIdAndUpdate(
      req.params.id,
      { $inc: { views: 1 } },
      { new: true }
    )
      .populate('applications.applicantProviderId', 'userId name category qualification university location is_available isLiveTracking lastLocationUpdatedAt avatarUrl whatsappNumber hourlyRate rateType')
      .populate('engagedUserIds', 'email');
    res.json(gig);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// Submit a quote / application to a piece job
router.route('/:id/apply').post(async (req, res) => {
  try {
    const {
      applicantUserId, applicantProviderId, applicantName,
      applicantQualification, applicantWhatsapp, proposedBudget,
      estimatedTime, pitch, lng, lat
    } = req.body;

    const gig = await Gig.findById(req.params.id);
    if (!gig) return res.status(404).json('Piece job not found');
    if (gig.expiresAt && gig.expiresAt <= new Date() && gig.status === 'open') {
      gig.status = 'expired_archived';
      gig.isArchived = true;
      gig.archivedAt = new Date();
      await gig.save();
      return res.status(400).json({ message: 'This piece job deadline has expired and it has been archived.' });
    }
    if (gig.status !== 'open' || gig.isRedFlagged || gig.isArchived) {
      return res.status(400).json({ message: 'This piece job is no longer accepting applications.' });
    }

    const alreadyApplied = gig.applications.some(
      (app) => String(app.applicantUserId) === String(applicantUserId)
    );
    if (alreadyApplied) {
      return res.status(400).json({ message: 'You have already submitted a quote for this piece job.' });
    }

    if (applicantProviderId && Number.isFinite(parseFloat(lng)) && Number.isFinite(parseFloat(lat))) {
      await Provider.findByIdAndUpdate(applicantProviderId, {
        location: { type: 'Point', coordinates: [parseFloat(lng), parseFloat(lat)] },
        lastLocationUpdatedAt: new Date(),
        isLiveTracking: true
      });
    }

    gig.applications.push({
      applicantUserId,
      applicantProviderId: applicantProviderId || undefined,
      applicantName,
      applicantQualification: applicantQualification || '',
      applicantWhatsapp: applicantWhatsapp || '',
      proposedBudget: Number(proposedBudget) || 0,
      estimatedTime: estimatedTime || '',
      pitch
    });

    await gig.save();
    const populatedGig = await Gig.findById(gig._id).populate(
      'applications.applicantProviderId',
      'userId name category qualification university location is_available isLiveTracking lastLocationUpdatedAt avatarUrl whatsappNumber hourlyRate rateType'
    );
    res.json(populatedGig);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// Poster updates an application status (shortlisted / accepted / declined)
router.route('/:id/application/:appId').patch(async (req, res) => {
  try {
    const { status } = req.body;
    const gig = await Gig.findById(req.params.id);
    if (!gig) return res.status(404).json('Piece job not found');

    const application = gig.applications.id(req.params.appId);
    if (!application) return res.status(404).json('Application not found');

    application.status = status;
    if (status === 'accepted') {
      const applicantUid = String(application.applicantUserId);
      if (!(gig.engagedUserIds || []).some((id) => String(id) === applicantUid)) {
        gig.engagedUserIds.push(application.applicantUserId);
      }
      gig.isRedFlagged = true;
      gig.redFlagReason = 'Engaged talent assigned — removed from public board';
      gig.status = 'engaged_removed';
    }

    await gig.save();
    res.json(gig);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// Poster extends the deadline / expiry date (and restores an expired_archived post to open)
router.route('/:id/extend').patch(async (req, res) => {
  try {
    const { userId, expiresAt } = req.body;
    const gig = await Gig.findById(req.params.id);
    if (!gig) return res.status(404).json({ message: 'Piece job not found' });

    if (userId && String(gig.posterId) !== String(userId)) {
      return res.status(403).json({ message: 'Only the piece-job owner can extend its deadline.' });
    }
    if (['done', 'completed'].includes(gig.status)) {
      return res.status(400).json({ message: 'Completed/done piece jobs cannot be extended.' });
    }

    let parsedExpiresAt = expiresAt ? new Date(expiresAt) : null;
    if (typeof expiresAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(expiresAt.trim())) {
      parsedExpiresAt = new Date(`${expiresAt.trim()}T23:59:59.999`);
    }
    if (!parsedExpiresAt || Number.isNaN(parsedExpiresAt.getTime()) || parsedExpiresAt <= new Date()) {
      return res.status(400).json({ message: 'New expiry date must be a valid future date.' });
    }

    gig.expiresAt = parsedExpiresAt;
    gig.isArchived = false;
    gig.archivedAt = undefined;
    if (gig.status === 'expired_archived' && !gig.isRedFlagged) {
      gig.status = 'open';
    }

    await gig.save();
    const populated = await Gig.findById(gig._id)
      .populate('applications.applicantProviderId', 'userId name category qualification university location is_available isLiveTracking lastLocationUpdatedAt avatarUrl whatsappNumber hourlyRate rateType')
      .populate('engagedUserIds', 'email');
    res.json(populated);
  } catch (err) {
    res.status(400).json({ message: 'Error extending deadline: ' + err.message });
  }
});

// Poster updates overall piece job status (open / in_progress / completed / done / closed)
router.route('/:id/status').patch(async (req, res) => {
  try {
    const { status } = req.body;
    const gig = await Gig.findById(req.params.id);
    if (!gig) return res.status(404).json('Piece job not found');

    const prevStatus = gig.status;
    gig.status = status;

    if (status === 'done' || status === 'completed') {
      gig.closedAsDoneAt = new Date();
      gig.isArchived = true;
      gig.archivedAt = new Date();
    } else if (status === 'closed') {
      gig.isArchived = true;
      gig.archivedAt = new Date();
    }

    await gig.save();

    // Credit accepted/engaged freelancers' profiles when job transitions to done or completed
    const wasFinished = ['done', 'completed'].includes(prevStatus);
    const isNowFinished = ['done', 'completed'].includes(status);
    if (!wasFinished && isNowFinished) {
      const creditedProviderIds = new Set();
      const acceptedApps = gig.applications.filter((app) => app.status === 'accepted' && app.applicantProviderId);
      for (const app of acceptedApps) {
        creditedProviderIds.add(String(app.applicantProviderId));
      }
      if (Array.isArray(gig.engagedUserIds) && gig.engagedUserIds.length > 0) {
        const engagedProviders = await Provider.find({ userId: { $in: gig.engagedUserIds } }).select('_id');
        for (const p of engagedProviders) {
          creditedProviderIds.add(String(p._id));
        }
      }
      for (const provId of creditedProviderIds) {
        await Provider.findByIdAndUpdate(provId, { $inc: { completedGigs: 1 } });
      }
    }

    res.json(gig);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

module.exports = router;
