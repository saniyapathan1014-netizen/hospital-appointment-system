/**
 * firebase-config.js
 * Initializes and configures the Firebase connection.
 * Exports active Auth and Firestore handles using browser ES module CDN.
 */

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getAnalytics } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-analytics.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// User provided Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyBuqqXB9eF6VU0ztLqYhNyzE5G5tacClfg",
  authDomain: "caresync-a9659.firebaseapp.com",
  projectId: "caresync-a9659",
  storageBucket: "caresync-a9659.firebasestorage.app",
  messagingSenderId: "1019011481335",
  appId: "1:1019011481335:web:fc0cd4ac486ad9780c1df2",
  measurementId: "G-YSPH4SHC1C"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);
const auth = getAuth(app);
const db = getFirestore(app);

// Export for other ES Modules
export { analytics, auth, db };
