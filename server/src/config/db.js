import mongoose from 'mongoose';

let listenersRegistered = false;

export async function connectDB(mongodbUri) {
  if (!mongodbUri) {
    throw new Error('connectDB requires a valid MongoDB connection URI.');
  }

  if (!listenersRegistered) {
    mongoose.connection.on('connected', () => {
      console.log('[db] MongoDB connected');
    });
    mongoose.connection.on('error', (err) => {
      console.error('[db] MongoDB connection error:', err.message);
    });
    mongoose.connection.on('disconnected', () => {
      console.warn('[db] MongoDB disconnected');
    });
    listenersRegistered = true;
  }

  await mongoose.connect(mongodbUri, {
    serverSelectionTimeoutMS: 5000,
  });

  return mongoose.connection;
}

export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
  }
}
