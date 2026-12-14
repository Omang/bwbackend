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

// Browse open piece jobs & micro-internships (strictly exclude filled, in_progress, completed, or closed jobs)
router.route('/').get(async (req, res) => {
  try {
    const { keyword, category, gigType, targetTalent, workMode, lng, lat, distance } = req.query;

    const query = {
      status: 'open',
      'applications.status': { $ne: 'accepted' }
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
      query.$or = [
        { title: { $regex: keyword, $options: 'i' } },
        { category: { $regex: keyword, $options: 'i' } },
        { description: { $regex: keyword, $options: 'i' } },
        { locationName: { $regex: keyword, $options: 'i' } },
        { skillsRequired: { $elemMatch: { $regex: keyword, $options: 'i' } } }
      ];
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
      skillsRequired, isTryBeforeHire, lng, lat
    } = req.body;

    const parsedLng = Number.isFinite(parseFloat(lng)) ? parseFloat(lng) : 25.9231;
    const parsedLat = Number.isFinite(parseFloat(lat)) ? parseFloat(lat) : -24.6282;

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

// Get piece jobs posted by a user (populate live applicant provider locations)
router.route('/user/:userId').get(async (req, res) => {
  try {
    const gigs = await Gig.find({ posterId: req.params.userId })
      .populate('applications.applicantProviderId', 'userId name category qualification university location is_available isLiveTracking lastLocationUpdatedAt avatarUrl whatsappNumber hourlyRate rateType')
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

// Get piece jobs applied to by a user
router.route('/applied/:userId').get(async (req, res) => {
  try {
    const gigs = await Gig.find({ 'applications.applicantUserId': req.params.userId }).sort({ createdAt: -1 });
    res.json(gigs);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// Get single gig and increment views
router.route('/:id').get(async (req, res) => {
  try {
    const gig = await Gig.findByIdAndUpdate(
      req.params.id,
      { $inc: { views: 1 } },
      { new: true }
    ).populate('applications.applicantProviderId', 'userId name category qualification university location is_available isLiveTracking lastLocationUpdatedAt avatarUrl whatsappNumber hourlyRate rateType');
    if (!gig) return res.status(404).json('Piece job not found');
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
    if (gig.status !== 'open') return res.status(400).json({ message: 'This piece job is no longer accepting applications.' });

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
      gig.status = 'filled';
    }

    await gig.save();
    res.json(gig);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// Poster updates overall piece job status (open / in_progress / completed / closed)
router.route('/:id/status').patch(async (req, res) => {
  try {
    const { status } = req.body;
    const gig = await Gig.findById(req.params.id);
    if (!gig) return res.status(404).json('Piece job not found');

    const prevStatus = gig.status;
    gig.status = status;
    await gig.save();

    // Credit accepted freelancer's profile when job transitions to completed
    if (prevStatus !== 'completed' && status === 'completed') {
      const acceptedApps = gig.applications.filter((app) => app.status === 'accepted' && app.applicantProviderId);
      for (const app of acceptedApps) {
        await Provider.findByIdAndUpdate(app.applicantProviderId, { $inc: { completedGigs: 1 } });
      }
    }

    res.json(gig);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

module.exports = router;
