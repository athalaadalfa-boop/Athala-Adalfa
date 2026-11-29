import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import {
  sanitizeCustomization,
  type CharacterCustomization,
} from './game/characterConfig';
import { sanitizeUsername } from './game/multiplayerProtocol';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(
  app,
  firebaseConfig.firestoreDatabaseId,
); /* CRITICAL: The app will break without this line */
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

/**
 * Validates connection to Firestore on startup per Firebase Integration Skill.
 */
export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export interface CloudOperativeProfile {
  ownerId: string;
  callsign: string;
  customization: CharacterCustomization;
}

/**
 * Loads the signed-in operative's profile from `/operativeProfiles/{uid}`.
 */
export async function loadCloudOperativeProfile(
  uid: string,
): Promise<CloudOperativeProfile | null> {
  const path = `operativeProfiles/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'operativeProfiles', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    const cleanCallsign = sanitizeUsername(
      typeof data.callsign === 'string' ? data.callsign : 'Operative',
    );
    const customization = sanitizeCustomization(data);
    return {
      ownerId: uid,
      callsign: cleanCallsign.valid ? cleanCallsign.username : 'Operative',
      customization,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Saves or updates the signed-in operative's callsign and 3D customization to `/operativeProfiles/{uid}`
 * strictly matching the schema & validation blueprint in `firebase-blueprint.json` and `firestore.rules`.
 */
export async function saveCloudOperativeProfile(
  uid: string,
  callsign: string,
  customization: CharacterCustomization,
): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return;
  const cleanNameResult = sanitizeUsername(callsign);
  const safeCallsign = cleanNameResult.valid ? cleanNameResult.username : 'Operative';
  const safeCustom = sanitizeCustomization(customization);
  const path = `operativeProfiles/${uid}`;
  const docRef = doc(db, 'operativeProfiles', uid);

  let exists = false;
  try {
    const snap = await getDoc(docRef);
    exists = snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  const baseFields = {
    callsign: safeCallsign,
    skinTone: safeCustom.skinTone,
    faceArchetype: safeCustom.faceArchetype,
    hairStyle: safeCustom.hairStyle,
    hairColor: safeCustom.hairColor,
    upperStyle: safeCustom.upperStyle,
    upperColor: safeCustom.upperColor,
    lowerStyle: safeCustom.lowerStyle,
    lowerColor: safeCustom.lowerColor,
    footwearStyle: safeCustom.footwearStyle,
    bracelets: safeCustom.bracelets,
    rings: safeCustom.rings,
    necklace: safeCustom.necklace,
    eyewear: safeCustom.eyewear,
    updatedAt: serverTimestamp(),
  };

  if (!exists) {
    try {
      await setDoc(docRef, {
        ownerId: uid,
        ...baseFields,
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  } else {
    try {
      await updateDoc(docRef, baseFields);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }
}

export async function signInWithGooglePopup(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  return cred.user;
}

export async function signOutFirebaseUser(): Promise<void> {
  await signOut(auth);
}

export { onAuthStateChanged, type User };
