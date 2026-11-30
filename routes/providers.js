const router = require('express').Router();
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

// 1. Geospatial & Talent Lookup Infrastructure
router.route('/').get(async (req, res) => {
  try {
    const { lng, lat, distance, keyword, category, talentType, workPreference } = req.query;

    const query = { is_available: true };

    if (category && category !== 'all') {
      query.category = category;
    }

    if (talentType && talentType !== 'all') {
      if (talentType === 'graduates') {
        query.talentType = { $in: ['graduate', 'postgraduate'] };
      } else if (talentType === 'builders') {
        query.talentType = { $in: ['builder', 'tradesperson'] };
      } else {
        query.talentType = talentType;
      }
    }

    if (workPreference && workPreference !== 'all') {
      query.workPreference = workPreference;
    }

    if (keyword) {
      query.$or = [
        { name: { $regex: keyword, $options: 'i' } },
        { category: { $regex: keyword, $options: 'i' } },
        { description: { $regex: keyword, $options: 'i' } },
        { qualification: { $regex: keyword, $options: 'i' } },
        { university: { $regex: keyword, $options: 'i' } },
        { skills: { $elemMatch: { $regex: keyword, $options: 'i' } } }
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

    let providersQuery = Provider.find(query);
    if (!(lng && lat && distance && parseInt(distance, 10) > 0)) {
      providersQuery = providersQuery.sort({ createdAt: -1 });
    }
    const providers = await providersQuery;
    res.json(providers);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// Add a new freelancer / provider profile
router.route('/add').post(async (req, res) => {
  try {
    const {
      userId, name, category, talentType, university, qualification, graduationYear,
      skills, hourlyRate, rateType, availabilityMode, workPreference,
      description, avatarUrl, whatsappNumber, facebookLink,
      capstoneProjects, servicePackages, is_available, lng, lat
    } = req.body;

    const parsedLng = Number.isFinite(parseFloat(lng)) ? parseFloat(lng) : 25.9231;
    const parsedLat = Number.isFinite(parseFloat(lat)) ? parseFloat(lat) : -24.6282;

    const newProvider = new Provider({
      userId,
      name,
      category,
      talentType: talentType || 'graduate',
      university: university || '',
      qualification: qualification || '',
      graduationYear: graduationYear || '',
      skills: parseSkills(skills),
      hourlyRate: Number(hourlyRate) || 0,
      rateType: rateType || 'negotiable',
      availabilityMode: availabilityMode || 'immediate',
      workPreference: workPreference || 'hybrid',
      description,
      avatarUrl,
      whatsappNumber,
      facebookLink,
      capstoneProjects: Array.isArray(capstoneProjects) ? capstoneProjects.filter((p) => p && p.title) : [],
      servicePackages: Array.isArray(servicePackages) ? servicePackages.filter((p) => p && p.title) : [],
      is_available: is_available !== undefined ? is_available : true,
      location: {
        type: 'Point',
        coordinates: [parsedLng, parsedLat]
      }
    });

    const saved = await newProvider.save();
    res.json(saved);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// 2. Toggle Availability Tracking (Yango/inDrive style Online/Offline)
router.route('/toggle/:id').patch(async (req, res) => {
  try {
    const provider = await Provider.findById(req.params.id);
    if (!provider) return res.status(404).json('Provider not found');

    const { lng, lat, isLiveTracking } = req.body || {};
    provider.is_available = !provider.is_available;

    if (provider.is_available) {
      if (Number.isFinite(parseFloat(lng)) && Number.isFinite(parseFloat(lat))) {
        provider.location = {
          type: 'Point',
          coordinates: [parseFloat(lng), parseFloat(lat)]
        };
        provider.lastLocationUpdatedAt = new Date();
      }
      if (isLiveTracking !== undefined) {
        provider.isLiveTracking = Boolean(isLiveTracking);
      }
    } else {
      provider.isLiveTracking = false;
    }

    await provider.save();

    res.json(provider);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// Update active/live current GPS location for an available graduate/freelancer
router.route('/:id/location').patch(async (req, res) => {
  try {
    const { lng, lat, isLiveTracking, setAvailable } = req.body;
    const parsedLng = parseFloat(lng);
    const parsedLat = parseFloat(lat);

    if (!Number.isFinite(parsedLng) || !Number.isFinite(parsedLat)) {
      return res.status(400).json({ message: 'Valid lng and lat coordinates are required.' });
    }

    const update = {
      location: {
        type: 'Point',
        coordinates: [parsedLng, parsedLat]
      },
      lastLocationUpdatedAt: new Date(),
      isLiveTracking: isLiveTracking !== undefined ? Boolean(isLiveTracking) : true
    };
    if (setAvailable) {
      update.is_available = true;
    }

    const provider = await Provider.findByIdAndUpdate(req.params.id, update, { new: true });
    if (!provider) return res.status(404).json('Provider not found');

    res.json(provider);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// Get single provider and increment views
router.route('/profile/:id').get(async (req, res) => {
  try {
    const provider = await Provider.findByIdAndUpdate(
      req.params.id,
      { $inc: { views: 1 } },
      { new: true }
    );
    if (!provider) return res.status(404).json('Provider not found');
    res.json(provider);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// Update provider details
router.route('/update/:id').patch(async (req, res) => {
  try {
    const {
      name, category, talentType, university, qualification, graduationYear,
      skills, hourlyRate, rateType, availabilityMode, workPreference,
      description, whatsappNumber, facebookLink, avatarUrl,
      capstoneProjects, servicePackages, lng, lat
    } = req.body;

    const updateFields = {
      name,
      category,
      talentType,
      university,
      qualification,
      graduationYear,
      skills: parseSkills(skills),
      hourlyRate: Number(hourlyRate) || 0,
      rateType,
      availabilityMode,
      workPreference,
      description,
      whatsappNumber,
      facebookLink
    };

    if (avatarUrl !== undefined) updateFields.avatarUrl = avatarUrl;
    if (Array.isArray(capstoneProjects)) {
      updateFields.capstoneProjects = capstoneProjects.filter((p) => p && p.title);
    }
    if (Array.isArray(servicePackages)) {
      updateFields.servicePackages = servicePackages.filter((p) => p && p.title);
    }
    if (lng !== undefined && lat !== undefined && Number.isFinite(parseFloat(lng)) && Number.isFinite(parseFloat(lat))) {
      updateFields.location = {
        type: 'Point',
        coordinates: [parseFloat(lng), parseFloat(lat)]
      };
    }

    const provider = await Provider.findByIdAndUpdate(
      req.params.id,
      updateFields,
      { new: true }
    );
    if (!provider) return res.status(404).json('Provider not found');
    res.json(provider);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// Add a recommendation / review
router.route('/:id/recommend').post(async (req, res) => {
  try {
    const { reviewerName, rating, text } = req.body;
    const provider = await Provider.findById(req.params.id);
    if (!provider) return res.status(404).json('Provider not found');

    provider.recommendations.push({ reviewerName, rating, text });
    await provider.save();
    res.json(provider);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

// Get profiles owned by user
router.route('/user/:userId').get(async (req, res) => {
  try {
    const providers = await Provider.find({ userId: req.params.userId }).sort({ createdAt: -1 });
    res.json(providers);
  } catch (err) {
    res.status(400).json('Error: ' + err);
  }
});

module.exports = router;
