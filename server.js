const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
require('dotenv').config();

const app = express();
const port = process.env.PORT || 5000;

const passport = require('passport');

const allowedOrigins = process.env.CLIENT_URL
  ? process.env.CLIENT_URL.split(',').map((origin) => origin.trim()).filter(Boolean)
  : null;

app.use(
  cors(
    allowedOrigins && allowedOrigins.length > 0
      ? { origin: allowedOrigins, credentials: true }
      : undefined
  )
);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// Passport middleware
require('./config/passport')(passport);
app.use(passport.initialize());

const uri = process.env.ATLAS_URI || 'mongodb://localhost:27017/foodapp';
mongoose.connect(uri); // Mongoose 6+ no longer needs useNewUrlParser and useUnifiedTopology

const connection = mongoose.connection;
connection.once('open', () => {
  console.log("MongoDB database connection established successfully");
});

const foodsRouter = require('./routes/foods');
app.use('/foods', foodsRouter);

const providersRouter = require('./routes/providers');
app.use('/providers', providersRouter);

const gigsRouter = require('./routes/gigs');
app.use('/gigs', gigsRouter);

const authRouter = require('./routes/auth');
app.use('/auth', authRouter);

const engagementsRouter = require('./routes/engagements');
app.use('/engagements', engagementsRouter);

const notificationsRouter = require('./routes/notifications');
app.use('/notifications', notificationsRouter);

app.get('/', (req, res) => {
    res.send('Backend server is running!');
});

app.get('/health', (req, res) => {
    res.json({ status: 'ok', service: 'bwbackend' });
});

app.listen(port, () => {
    console.log(`Server is running on port: ${port}`);
});
