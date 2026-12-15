import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

const adminApp =
  getApps().length === 0
    ? initializeApp({ projectId: firebaseConfig.projectId })
    : getApp();

export const adminAuth = getAuth(adminApp);
