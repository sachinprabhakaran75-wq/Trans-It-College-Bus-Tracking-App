const admin = require('firebase-admin');
const path = require('path');

function initAdminApp() {
  if (admin.apps.length) return admin.app();
  const envJson = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (envJson) {
    const parsed = JSON.parse(envJson);
    return admin.initializeApp({ credential: admin.credential.cert(parsed) });
  }
  const serviceAccountPath = path.resolve(process.cwd(), '..', '..', 'firebase-service-account.json');
  try {
    const serviceAccount = require(serviceAccountPath);
    return admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  } catch (e) {
    return admin.initializeApp();
  }
}

initAdminApp();
const db = admin.firestore();

async function verifyAdminRequest(req) {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { status: 401, error: 'Missing Authorization Bearer token' };
  }
  try {
    const decoded = await admin.auth().verifyIdToken(match[1], true);
    if (decoded.admin !== true && decoded.role !== 'admin') {
      return { status: 403, error: 'Forbidden: Administrator privileges required' };
    }
    return { decoded };
  } catch (err) {
    return { status: 401, error: 'Invalid or expired authentication token' };
  }
}

export default async function handler(req, res) {
  try {
    const authCheck = await verifyAdminRequest(req);
    if (authCheck.error) {
      return res.status(authCheck.status).json({ error: authCheck.error });
    }

    if (req.method === 'GET') {
      const list = await admin.auth().listUsers(1000);
      const users = await Promise.all(
        list.users.map(async (u) => {
          const doc = await db.collection('users').doc(u.uid).get().catch(() => null);
          return {
            uid: u.uid,
            email: u.email,
            displayName: u.displayName,
            disabled: u.disabled,
            customClaims: u.customClaims || {},
            firestore: doc ? doc.data() : null,
          };
        })
      );
      return res.status(200).json({ users });
    }

    if (req.method === 'POST') {
      const { uid } = req.body || {};
      if (!uid || typeof uid !== 'string') return res.status(400).json({ error: 'uid required' });
      await admin.auth().revokeRefreshTokens(uid);
      return res.status(200).json({ ok: true });
    }

    if (req.method === 'DELETE') {
      const { uid } = req.body || {};
      if (!uid || typeof uid !== 'string') return res.status(400).json({ error: 'uid required' });
      if (uid === authCheck.decoded.uid) {
        return res.status(400).json({ error: 'Cannot delete currently authenticated admin account' });
      }
      await admin.auth().deleteUser(uid);
      await db.collection('users').doc(uid).delete().catch(() => {});
      return res.status(200).json({ ok: true });
    }

    res.setHeader('Allow', ['GET', 'POST', 'DELETE']);
    return res.status(405).end(`Method ${req.method} Not Allowed`);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
