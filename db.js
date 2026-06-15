/**
 * db.js
 * Firestore Relational Database Adapter.
 * Syncs Firestore collections with a local cache in real-time.
 * Reads and writes production Firestore collections without preloaded defaults.
 */

import { db } from "./firebase-config.js";
import { 
    collection, 
    doc, 
    setDoc, 
    deleteDoc, 
    onSnapshot,
    getDocs,
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// Cache for local queries
const Cache = {
    doctors: [],
    admins: [],
    patients: [],
    appointments: [],
    availability: [],
    audit_logs: [],
    initialized: false
};

function normalizeDocument(docSnap) {
    const data = docSnap.data();
    const rawId = data.id ?? docSnap.id;
    const idAsNumber = Number(rawId);
    return {
        ...data,
        id: Number.isFinite(idAsNumber) && String(rawId).trim() !== '' ? idAsNumber : rawId
    };
}

function normalizeId(value) {
    const idAsNumber = Number(value);
    return Number.isFinite(idAsNumber) && String(value).trim() !== '' ? idAsNumber : value;
}

function normalizeDate(value) {
    if (!value) return value;
    if (typeof value === 'string') {
        if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
        if (value.includes('T')) return value.split('T')[0];
        const slashMatch = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
        if (slashMatch) {
            const [, month, day, year] = slashMatch;
            return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
        }
    }
    return value;
}

function normalizeStatus(value) {
    if (!value) return "Scheduled";
    const normalized = String(value).trim().toLowerCase();
    if (normalized === "scheduled") return "Scheduled";
    if (normalized === "completed") return "Completed";
    if (normalized === "cancelled" || normalized === "canceled") return "Cancelled";
    if (normalized === "no-show" || normalized === "no show") return "No-show";
    return value;
}

function normalizeAppointmentRecord(app) {
    const doctorId = app.doctor_id ?? app.doctorId;
    const doctorUid = app.doctor_uid ?? app.doctorUid;
    const patientId = app.patient_id ?? app.patientId;
    const appointmentDate = app.appointment_date ?? app.appointmentDate ?? app.date;
    const slotTime = app.slot_time ?? app.slotTime ?? app.time;

    return {
        ...app,
        doctor_id: doctorId === undefined || doctorId === null ? null : normalizeId(doctorId),
        doctor_uid: doctorUid === undefined || doctorUid === null ? null : normalizeId(doctorUid),
        patient_id: patientId === undefined || patientId === null ? null : normalizeId(patientId),
        appointment_date: appointmentDate === undefined ? null : normalizeDate(appointmentDate),
        slot_time: slotTime === undefined ? null : slotTime,
        status: normalizeStatus(app.status)
    };
}

function normalizeAvailabilityRecord(availability) {
    const doctorId = availability.doctor_id ?? availability.doctorId;
    const startTime = availability.start_time ?? availability.startTime;
    const endTime = availability.end_time ?? availability.endTime;

    return {
        ...availability,
        doctor_id: doctorId === undefined || doctorId === null ? null : normalizeId(doctorId),
        date: availability.date === undefined ? null : normalizeDate(availability.date),
        start_time: startTime === undefined ? null : startTime,
        end_time: endTime === undefined ? null : endTime
    };
}

function idKey(value) {
    return String(value);
}

function cloneRecord(record) {
    if (typeof structuredClone === 'function') {
        return structuredClone(record);
    }
    return JSON.parse(JSON.stringify(record));
}

function cloneList(list) {
    return list.map(cloneRecord);
}

// Diff-sync local modifications back to Firestore
async function syncCollection(colName, newList, currentList) {
    const colRef = collection(db, colName);
    
    // Convert current cache list to map by ID
    const currentMap = new Map(currentList.map(item => [idKey(item.id), item]));
    const newMap = new Map(newList.map(item => [idKey(item.id), item]));

    // Find added or updated items
    for (const [id, newItem] of newMap.entries()) {
        const currentItem = currentMap.get(id);
        if (!currentItem || JSON.stringify(currentItem) !== JSON.stringify(newItem)) {
            console.info(`[CareSync] writing ${colName} document`, {
                id,
                exists: Boolean(currentItem),
                payload: newItem
            });
            // Write to Firestore (ensure doc ID is string)
            await setDoc(doc(colRef, String(id)), newItem);
        }
    }

    // Find deleted items
    for (const id of currentMap.keys()) {
        if (!newMap.has(id)) {
            console.info(`[CareSync] deleting ${colName} document`, { id });
            await deleteDoc(doc(colRef, String(id)));
        }
    }
}

// HMS_DB Wrapper Object
const HMS_DB = {
    // Read local caches
    getDoctors() { return cloneList(Cache.doctors); },
    getAdmins() { return cloneList(Cache.admins); },
    getPatients() { return cloneList(Cache.patients); },
    getAppointments() { return cloneList(Cache.appointments); },
    getAvailability() { return cloneList(Cache.availability); },
    getAuditLogs() { return cloneList(Cache.audit_logs); },

    // Write back triggers
    async saveAdmins(admins) {
        await syncCollection('admins', admins, Cache.admins);
        Cache.admins = cloneList(admins);
    },
    async saveDoctors(doctors) {
        await syncCollection('doctors', doctors, Cache.doctors);
        Cache.doctors = cloneList(doctors);
    },
    async savePatients(patients) {
        await syncCollection('patients', patients, Cache.patients);
        Cache.patients = cloneList(patients);
    },
    async saveAppointments(appointments) {
        const normalizedAppointments = appointments.map(normalizeAppointmentRecord);
        console.info("[CareSync] saveAppointments diff input", {
            cachedCount: Cache.appointments.length,
            nextCount: normalizedAppointments.length,
            cached: Cache.appointments.map(app => ({
                id: app.id,
                doctor_id: app.doctor_id,
                patient_id: app.patient_id,
                appointment_date: app.appointment_date,
                slot_time: app.slot_time,
                status: app.status
            })),
            next: normalizedAppointments.map(app => ({
                id: app.id,
                doctor_id: app.doctor_id,
                patient_id: app.patient_id,
                appointment_date: app.appointment_date,
                slot_time: app.slot_time,
                status: app.status
            }))
        });
        await syncCollection('appointments', normalizedAppointments, Cache.appointments);
        Cache.appointments = cloneList(normalizedAppointments);
    },
    async saveAvailability(availability) {
        const normalizedAvailability = availability.map(normalizeAvailabilityRecord);
        await syncCollection('availability', normalizedAvailability, Cache.availability);
        Cache.availability = cloneList(normalizedAvailability);
    },
    async saveAuditLogs(auditLogs) {
        await syncCollection('audit_logs', auditLogs, Cache.audit_logs);
        Cache.audit_logs = cloneList(auditLogs);
    },

    // Clear database
    async clearAll() {
        console.log("Clearing all cloud collections...");
        
        const clearCollection = async (name) => {
            const colRef = collection(db, name);
            const snap = await getDocs(colRef);
            for (const docSnap of snap.docs) {
                await deleteDoc(doc(colRef, docSnap.id));
            }
        };

        await clearCollection('doctors');
        await clearCollection('patients');
        await clearCollection('appointments');
        await clearCollection('availability');
        await clearCollection('audit_logs');
    },

    // Await database ready promise
    async waitReady() {
        if (Cache.initialized) return Promise.resolve();
        return new Promise((resolve) => {
            const interval = setInterval(() => {
                if (Cache.initialized) {
                    clearInterval(interval);
                    resolve();
                }
            }, 100);
        });
    }
};

// Initialize listeners to synchronize Firestore with Cache
function initializeSync() {
    let loadedCount = 0;
    const collections = ['admins', 'doctors', 'patients', 'appointments', 'availability', 'audit_logs'];

    const checkComplete = () => {
        loadedCount++;
        if (loadedCount >= collections.length) {
            Cache.initialized = true;
            console.log("Firestore real-time sync cache ready.", Cache);
        }
    };

    // Listeners
    onSnapshot(collection(db, 'admins'), (snapshot) => {
        Cache.admins = snapshot.docs.map(normalizeDocument);
        if (loadedCount < collections.length) checkComplete();
        window.dispatchEvent(new CustomEvent('hms-db-update', { detail: { table: 'admins' } }));
    }, err => console.error("Firestore admins sync error:", err));

    onSnapshot(collection(db, 'doctors'), (snapshot) => {
        Cache.doctors = snapshot.docs.map(normalizeDocument);
        if (loadedCount < collections.length) checkComplete();
        // Dispatch event for UI binding
        window.dispatchEvent(new CustomEvent('hms-db-update', { detail: { table: 'doctors' } }));
    }, err => console.error("Firestore doctors sync error:", err));

    onSnapshot(collection(db, 'patients'), (snapshot) => {
        Cache.patients = snapshot.docs.map(normalizeDocument);
        if (loadedCount < collections.length) checkComplete();
        window.dispatchEvent(new CustomEvent('hms-db-update', { detail: { table: 'patients' } }));
    }, err => console.error("Firestore patients sync error:", err));

    onSnapshot(collection(db, 'appointments'), (snapshot) => {
        Cache.appointments = snapshot.docs
            .map(normalizeDocument)
            .map(normalizeAppointmentRecord);
        console.info("[CareSync] appointments snapshot", Cache.appointments.map(app => ({
            id: app.id,
            doctor_id: app.doctor_id,
            patient_id: app.patient_id,
            appointment_date: app.appointment_date,
            slot_time: app.slot_time,
            status: app.status
        })));
        if (loadedCount < collections.length) checkComplete();
        window.dispatchEvent(new CustomEvent('hms-db-update', { detail: { table: 'appointments' } }));
    }, err => console.error("Firestore appointments sync error:", err));

    onSnapshot(collection(db, 'availability'), (snapshot) => {
        Cache.availability = snapshot.docs
            .map(normalizeDocument)
            .map(normalizeAvailabilityRecord);
        if (loadedCount < collections.length) checkComplete();
        window.dispatchEvent(new CustomEvent('hms-db-update', { detail: { table: 'availability' } }));
    }, err => console.error("Firestore availability sync error:", err));

    onSnapshot(collection(db, 'audit_logs'), (snapshot) => {
        Cache.audit_logs = snapshot.docs.map(normalizeDocument);
        if (loadedCount < collections.length) checkComplete();
        window.dispatchEvent(new CustomEvent('hms-db-update', { detail: { table: 'audit_logs' } }));
    }, err => console.error("Firestore audit logs sync error:", err));
}

// Start listeners
initializeSync();

// Bind to window for the browser API adapter
window.HMS_DB = HMS_DB;

export { HMS_DB };
