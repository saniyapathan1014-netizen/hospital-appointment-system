/**
 * server.js
 * Browser API adapter using Firebase Auth & Firestore synced database.
 * Provides a fetch-compatible API facade for the static frontend.
 */

import { auth } from "./firebase-config.js";
import { 
    signInWithEmailAndPassword,
    createUserWithEmailAndPassword 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { HMS_DB } from "./db.js";

(function() {
    const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
    const STAFF_STATUSES = ['Active', 'Inactive'];
    const ADMIN_ROLES = ['Super Admin', 'Hospital Admin', 'Operations Admin'];

    function normalizeId(value) {
        const decoded = typeof value === 'string' ? decodeURIComponent(value) : value;
        const idAsNumber = Number(decoded);
        return Number.isFinite(idAsNumber) && String(decoded).trim() !== '' ? idAsNumber : decoded;
    }

    function sameId(left, right) {
        if (left === undefined || left === null || right === undefined || right === null) {
            return false;
        }
        return String(left).trim() === String(right).trim();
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

    function formatDateInputValue(date) {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    function nextNumericId(records) {
        const numericIds = records
            .map(record => Number(record.id))
            .filter(id => Number.isFinite(id));
        return numericIds.length > 0 ? Math.max(...numericIds) + 1 : 1;
    }

    function nowIso() {
        return new Date().toISOString();
    }

    function normalizeAccountStatus(value) {
        const normalized = String(value || 'Active').trim().toLowerCase();
        return normalized === 'inactive' ? 'Inactive' : 'Active';
    }

    function normalizeAdminRole(value) {
        const role = String(value || 'Hospital Admin').trim();
        return ADMIN_ROLES.includes(role) ? role : 'Hospital Admin';
    }

    function getAdminRole(admin) {
        return normalizeAdminRole(admin.admin_role || admin.role_name || admin.account_role || admin.role);
    }

    function publicUser(user, role) {
        const { password_hash, password, ...safeUser } = user;
        return { ...safeUser, role };
    }

    function assertAuthenticated(user) {
        if (!user) {
            return { status: 401, data: { message: "Unauthorized. Please log in." } };
        }
        return null;
    }

    function assertAdmin(user) {
        const authError = assertAuthenticated(user);
        if (authError) return authError;
        if (user.role !== 'admin') {
            return { status: 403, data: { message: "Access Denied." } };
        }
        return null;
    }

    function assertSuperAdmin(user) {
        const adminError = assertAdmin(user);
        if (adminError) return adminError;
        const admin = window.HMS_DB.getAdmins().find(a => sameId(a.id, user.id));
        if (!admin || getAdminRole(admin) !== 'Super Admin') {
            return { status: 403, data: { message: "Only Super Admin can perform this action." } };
        }
        return null;
    }

    function isStrongPassword(password) {
        return typeof password === 'string' &&
            password.length >= 8 &&
            /[A-Z]/.test(password) &&
            /[a-z]/.test(password) &&
            /\d/.test(password);
    }

    async function hashPassword(password) {
        const payload = new TextEncoder().encode(`caresync:${password}`);
        const digest = await crypto.subtle.digest('SHA-256', payload);
        return Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, '0')).join('');
    }

    async function passwordMatches(password, storedHash) {
        if (!storedHash) return false;
        return await hashPassword(password) === storedHash;
    }

    async function writeAuditLog(action, entityType, entityId, user, changes = {}) {
        const auditLogs = window.HMS_DB.getAuditLogs ? window.HMS_DB.getAuditLogs() : [];
        auditLogs.push({
            id: nextNumericId(auditLogs),
            action,
            entity_type: entityType,
            entity_id: entityId,
            actor_role: user ? user.role : 'system',
            actor_id: user ? user.id : null,
            changes,
            created_at: nowIso()
        });
        if (window.HMS_DB.saveAuditLogs) {
            await window.HMS_DB.saveAuditLogs(auditLogs);
        }
    }

    // Helper: Parse Query Parameters
    function parseQueryParams(url) {
        const params = {};
        const queryString = url.split('?')[1];
        if (queryString) {
            queryString.split('&').forEach(pair => {
                const [key, value] = pair.split('=');
                params[decodeURIComponent(key)] = decodeURIComponent(value || '');
            });
        }
        return params;
    }

    // Helper: Get Request User from Authorization Header
    function getAuthenticatedUser(headers) {
        const authHeader = headers && (headers['Authorization'] || headers['authorization']);
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return null;
        }
        const token = authHeader.substring(7); // Remove 'Bearer '
        const tokenMatch = token.match(/^hms_(patient|doctor|admin)_(.+?)_(\d{13})$/);
        if (!tokenMatch) {
            return null;
        }
        const issuedAt = Number(tokenMatch[3]);
        if (!Number.isFinite(issuedAt) || Date.now() - issuedAt > SESSION_TTL_MS) {
            return null;
        }
        return {
            role: tokenMatch[1],
            id: normalizeId(decodeURIComponent(tokenMatch[2]))
        };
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

    function getAppointments() {
        return window.HMS_DB.getAppointments().map(normalizeAppointmentRecord);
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

    function getAvailability() {
        return window.HMS_DB.getAvailability().map(normalizeAvailabilityRecord);
    }

    function getDoctorByIdentifier(doctorIdentifier) {
        const normalizedDoctorId = normalizeId(doctorIdentifier);
        return window.HMS_DB.getDoctors().find(doctor =>
            sameId(doctor.id, normalizedDoctorId) ||
            sameId(doctor.uid, normalizedDoctorId)
        );
    }

    function getDoctorIdentity(doctorIdentifier) {
        const normalizedDoctorId = normalizeId(doctorIdentifier);
        const doctor = getDoctorByIdentifier(normalizedDoctorId);
        const aliases = [normalizedDoctorId];

        if (doctor) {
            aliases.push(doctor.id);
            if (doctor.uid) aliases.push(doctor.uid);
        }

        return {
            doctor,
            canonicalId: doctor ? normalizeId(doctor.id) : normalizedDoctorId,
            uid: doctor && doctor.uid ? normalizeId(doctor.uid) : null,
            aliases: [...new Set(aliases.filter(value => value !== undefined && value !== null).map(value => String(value).trim()))]
        };
    }

    function appointmentMatchesDoctor(app, doctorIdentity) {
        return doctorIdentity.aliases.some(id =>
            sameId(app.doctor_id, id) ||
            sameId(app.doctor_uid, id) ||
            sameId(app.doctorId, id) ||
            sameId(app.doctorUid, id)
        );
    }

    function availabilityMatchesDoctor(availability, doctorIdentity) {
        return doctorIdentity.aliases.some(id =>
            sameId(availability.doctor_id, id) ||
            sameId(availability.doctorId, id)
        );
    }

    // Helper: Time Formatting & Helper Functions
    function timeToMinutes(timeStr) {
        const [hours, minutes] = timeStr.split(':').map(Number);
        return hours * 60 + minutes;
    }

    function minutesToTime(minutes) {
        const hours = Math.floor(minutes / 60);
        const mins = minutes % 60;
        return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
    }

    function formatAMPM(time24) {
        const [h, m] = time24.split(':');
        let hours = parseInt(h, 10);
        const ampm = hours >= 12 ? 'PM' : 'AM';
        hours = hours % 12;
        hours = hours ? hours : 12;
        return `${hours}:${m} ${ampm}`;
    }

    // Router and Route Handlers
    const routes = {};

    // 1. Authentication Routes
    routes['POST /api/auth/login'] = async (body) => {
        const { email, password, role } = body;
        if (!email || !password || !role) {
            return { status: 400, data: { message: "Email, password, and role are required." } };
        }

        if (role === 'doctor') {
            const doctors = window.HMS_DB.getDoctors();
            const doctor = doctors.find(d => d.email && d.email.toLowerCase() === email.toLowerCase());
            if (doctor && doctor.password_hash) {
                if (normalizeAccountStatus(doctor.status || doctor.account_status) !== 'Active') {
                    return { status: 403, data: { message: "Doctor account is inactive." } };
                }
                if (!(await passwordMatches(password, doctor.password_hash))) {
                    return { status: 401, data: { message: "Invalid email or password." } };
                }
                return {
                    status: 200,
                    data: {
                        token: `hms_doctor_${encodeURIComponent(doctor.id)}_${Date.now()}`,
                        user: publicUser(doctor, 'doctor')
                    }
                };
            }
        }

        if (role === 'admin') {
            const admins = window.HMS_DB.getAdmins();
            const admin = admins.find(a => a.email && a.email.toLowerCase() === email.toLowerCase());
            if (admin && admin.password_hash) {
                if (normalizeAccountStatus(admin.status || admin.account_status) !== 'Active') {
                    return { status: 403, data: { message: "Admin account is inactive." } };
                }
                if (!(await passwordMatches(password, admin.password_hash))) {
                    return { status: 401, data: { message: "Invalid email or password." } };
                }
                return {
                    status: 200,
                    data: {
                        token: `hms_admin_${encodeURIComponent(admin.id)}_${Date.now()}`,
                        user: publicUser({ ...admin, admin_role: getAdminRole(admin) }, 'admin')
                    }
                };
            }
        }

        try {
            const authUserCredential = await signInWithEmailAndPassword(auth, email, password);
            const user = authUserCredential.user;

            // Resolve profiles based on role
            if (role === 'admin') {
                const admins = window.HMS_DB.getAdmins();
                const admin = admins.find(a =>
                    (a.uid && a.uid === user.uid) ||
                    (a.email && a.email.toLowerCase() === email.toLowerCase())
                );
                if (!admin) {
                    return { status: 403, data: { message: "Admin profile record not found in database." } };
                }
                if (normalizeAccountStatus(admin.status || admin.account_status) !== 'Active') {
                    return { status: 403, data: { message: "Admin account is inactive." } };
                }
                return {
                    status: 200,
                    data: {
                        token: `hms_admin_${encodeURIComponent(admin.id)}_${Date.now()}`,
                        user: publicUser({ ...admin, uid: user.uid, admin_role: getAdminRole(admin) }, 'admin')
                    }
                };
            }

            if (role === 'doctor') {
                const doctors = window.HMS_DB.getDoctors();
                const doctor = doctors.find(d => d.email.toLowerCase() === email.toLowerCase());
                if (doctor) {
                    if (normalizeAccountStatus(doctor.status || doctor.account_status) !== 'Active') {
                        return { status: 403, data: { message: "Doctor account is inactive." } };
                    }
                    return {
                        status: 200,
                        data: {
                            token: `hms_doctor_${encodeURIComponent(doctor.id)}_${Date.now()}`,
                            user: publicUser({ ...doctor, uid: user.uid }, 'doctor')
                        }
                    };
                }
                return { status: 404, data: { message: "Doctor profile record not found in database." } };
            }

            if (role === 'patient') {
                const patients = window.HMS_DB.getPatients();
                const patient = patients.find(p => p.email.toLowerCase() === email.toLowerCase());
                if (patient) {
                    return {
                        status: 200,
                        data: {
                            token: `hms_patient_${encodeURIComponent(patient.id)}_${Date.now()}`,
                            user: { id: patient.id, name: patient.name, email: patient.email, phone: patient.phone, medical_history: patient.medical_history, role: 'patient', uid: user.uid }
                        }
                    };
                }
                return { status: 404, data: { message: "Patient profile record not found in database." } };
            }

            return { status: 400, data: { message: "Invalid role specified." } };

        } catch (e) {
            console.error("Firebase Login Error:", e);
            let errMsg = "Authentication failed.";
            if (e.code === 'auth/wrong-password' || e.code === 'auth/invalid-credential') {
                errMsg = "Invalid email or password.";
            } else if (e.code === 'auth/user-not-found') {
                errMsg = "User account not found.";
            } else if (e.message) {
                errMsg = e.message;
            }
            return { status: 401, data: { message: errMsg } };
        }
    };

    routes['POST /api/auth/register'] = async (body) => {
        const { name, email, phone, password, medical_history } = body;
        if (!name || !email || !phone || !password) {
            return { status: 400, data: { message: "All fields (name, email, phone, password) are required." } };
        }

        try {
            // Check if patient email already registered in memory cache
            const patients = window.HMS_DB.getPatients();
            if (patients.some(p => p.email.toLowerCase() === email.toLowerCase())) {
                return { status: 409, data: { message: "A patient with this email already exists." } };
            }

            // Create user in Firebase Auth
            const authUserCredential = await createUserWithEmailAndPassword(auth, email, password);
            const user = authUserCredential.user;

            // Save details to patients collection
            const newId = nextNumericId(patients);
            const newPatient = {
                id: newId,
                name,
                email,
                phone,
                medical_history: medical_history || "",
                uid: user.uid
            };

            patients.push(newPatient);
            await window.HMS_DB.savePatients(patients);

            return {
                status: 201,
                data: {
                    message: "Registration successful!",
                    token: `hms_patient_${encodeURIComponent(newPatient.id)}_${Date.now()}`,
                    user: { id: newPatient.id, name, email, phone, medical_history: newPatient.medical_history, role: 'patient', uid: user.uid }
                }
            };
        } catch (e) {
            console.error("Firebase Registration Error:", e);
            let errMsg = "Registration failed.";
            if (e.code === 'auth/email-already-in-use') {
                errMsg = "The email address is already in use.";
            } else if (e.code === 'auth/weak-password') {
                errMsg = "The password is too weak.";
            } else if (e.message) {
                errMsg = e.message;
            }
            return { status: 400, data: { message: errMsg } };
        }
    };

    routes['POST /api/auth/logout'] = async () => {
        return { status: 200, data: { message: "Logged out successfully." } };
    };

    routes['POST /api/auth/forgot-password'] = async (body) => {
        if (!body || !body.email || !body.role) {
            return { status: 400, data: { message: "Email and role are required." } };
        }
        await writeAuditLog('FORGOT_PASSWORD_REQUEST', body.role, body.email, null, { email: body.email });
        return { status: 200, data: { message: "Password reset request recorded. Email delivery is not configured in this static build." } };
    };

    routes['POST /api/auth/reset-password'] = async (body) => {
        if (!body || !body.email || !body.role || !body.password) {
            return { status: 400, data: { message: "Email, role, and new password are required." } };
        }
        if (!isStrongPassword(body.password)) {
            return { status: 400, data: { message: "Password must be at least 8 characters and include uppercase, lowercase, and a number." } };
        }

        const collectionName = body.role === 'doctor' ? 'doctors' : body.role === 'admin' ? 'admins' : null;
        if (!collectionName) {
            return { status: 400, data: { message: "Only doctor and admin password reset is supported in this static build." } };
        }

        const list = collectionName === 'doctors' ? window.HMS_DB.getDoctors() : window.HMS_DB.getAdmins();
        const index = list.findIndex(item => item.email && item.email.toLowerCase() === String(body.email).toLowerCase());
        if (index === -1) {
            return { status: 404, data: { message: "Account not found." } };
        }

        list[index].password_hash = await hashPassword(body.password);
        list[index].updated_at = nowIso();
        if (collectionName === 'doctors') {
            await window.HMS_DB.saveDoctors(list);
        } else {
            await window.HMS_DB.saveAdmins(list);
        }
        await writeAuditLog('RESET_PASSWORD', body.role, list[index].id, null, { email: body.email });
        return { status: 200, data: { message: "Password reset successfully." } };
    };

    // 2. Doctor Routes
    routes['POST /api/doctors'] = async (body, user) => {
        const adminError = assertAdmin(user);
        if (adminError) return adminError;

        const required = ['name', 'email', 'phone', 'specialization', 'license_number', 'experience', 'department', 'qualification', 'gender', 'date_of_birth', 'address', 'password'];
        const missing = required.filter(field => !body[field]);
        if (missing.length) {
            return { status: 400, data: { message: `Missing required fields: ${missing.join(', ')}` } };
        }
        if (!isStrongPassword(body.password)) {
            return { status: 400, data: { message: "Password must be at least 8 characters and include uppercase, lowercase, and a number." } };
        }

        const doctors = window.HMS_DB.getDoctors();
        const email = String(body.email).trim().toLowerCase();
        const licenseNumber = String(body.license_number).trim();
        if (doctors.some(d => d.email && d.email.toLowerCase() === email)) {
            return { status: 409, data: { message: "Doctor email already exists." } };
        }
        if (doctors.some(d => d.license_number && String(d.license_number).toLowerCase() === licenseNumber.toLowerCase())) {
            return { status: 409, data: { message: "Medical license number already exists." } };
        }

        const timestamp = nowIso();
        const newDoctor = {
            id: nextNumericId(doctors),
            name: String(body.name).trim(),
            email,
            phone: String(body.phone).trim(),
            specialization: String(body.specialization).trim(),
            license_number: licenseNumber,
            experience: parseInt(body.experience, 10),
            department: String(body.department).trim(),
            qualification: String(body.qualification).trim(),
            gender: String(body.gender).trim(),
            date_of_birth: normalizeDate(body.date_of_birth),
            address: String(body.address).trim(),
            avatar: body.avatar || body.profile_picture || "",
            profile_picture: body.profile_picture || body.avatar || "",
            consultation_fee: parseInt(body.consultation_fee || 0, 10),
            bio: body.bio || "",
            status: normalizeAccountStatus(body.status),
            password_hash: await hashPassword(body.password),
            created_at: timestamp,
            updated_at: timestamp
        };

        doctors.push(newDoctor);
        await window.HMS_DB.saveDoctors(doctors);
        await writeAuditLog('CREATE_DOCTOR', 'doctor', newDoctor.id, user, { email, license_number: licenseNumber });

        return {
            status: 201,
            data: {
                message: "Doctor account created. Share the temporary credentials securely.",
                doctor: publicUser(newDoctor, 'doctor'),
                email_delivery: "Email service is not configured in the static app; credentials are ready for manual delivery."
            }
        };
    };

    routes['GET /api/doctors'] = async (body, user, params) => {
        const doctors = window.HMS_DB.getDoctors();
        let filtered = [...doctors];

        if (params.specialization) {
            filtered = filtered.filter(d => d.specialization.toLowerCase() === params.specialization.toLowerCase());
        }
        if (params.search) {
            const term = params.search.toLowerCase();
            filtered = filtered.filter(d => d.name.toLowerCase().includes(term) || d.specialization.toLowerCase().includes(term));
        }

        return { status: 200, data: filtered };
    };

    routes['GET /api/doctors/:id'] = async (body, user, params, urlParts) => {
        const doctorIdentity = getDoctorIdentity(urlParts[3]);
        if (!doctorIdentity.doctor) {
            return { status: 404, data: { message: "Doctor not found." } };
        }
        return { status: 200, data: publicUser(doctorIdentity.doctor, 'doctor') };
    };

    routes['PUT /api/doctors/:id'] = async (body, user, params, urlParts) => {
        const adminError = assertAdmin(user);
        if (adminError) return adminError;

        const doctors = window.HMS_DB.getDoctors();
        const doctorIdentity = getDoctorIdentity(urlParts[3]);
        const index = doctors.findIndex(d => sameId(d.id, doctorIdentity.canonicalId));
        if (index === -1) {
            return { status: 404, data: { message: "Doctor not found." } };
        }

        const email = body.email ? String(body.email).trim().toLowerCase() : doctors[index].email;
        const licenseNumber = body.license_number ? String(body.license_number).trim() : doctors[index].license_number;
        if (doctors.some(d => !sameId(d.id, doctors[index].id) && d.email && d.email.toLowerCase() === email)) {
            return { status: 409, data: { message: "Doctor email already exists." } };
        }
        if (licenseNumber && doctors.some(d => !sameId(d.id, doctors[index].id) && d.license_number && String(d.license_number).toLowerCase() === licenseNumber.toLowerCase())) {
            return { status: 409, data: { message: "Medical license number already exists." } };
        }

        const updatedDoctor = {
            ...doctors[index],
            name: body.name ?? doctors[index].name,
            email,
            phone: body.phone ?? doctors[index].phone,
            specialization: body.specialization ?? doctors[index].specialization,
            license_number: licenseNumber,
            experience: body.experience ? parseInt(body.experience, 10) : doctors[index].experience,
            department: body.department ?? doctors[index].department,
            qualification: body.qualification ?? doctors[index].qualification,
            gender: body.gender ?? doctors[index].gender,
            date_of_birth: body.date_of_birth ? normalizeDate(body.date_of_birth) : doctors[index].date_of_birth,
            address: body.address ?? doctors[index].address,
            avatar: body.avatar ?? body.profile_picture ?? doctors[index].avatar,
            profile_picture: body.profile_picture ?? body.avatar ?? doctors[index].profile_picture,
            consultation_fee: body.consultation_fee ? parseInt(body.consultation_fee, 10) : doctors[index].consultation_fee,
            bio: body.bio ?? doctors[index].bio,
            status: normalizeAccountStatus(body.status || doctors[index].status),
            updated_at: nowIso()
        };
        if (body.password) {
            if (!isStrongPassword(body.password)) {
                return { status: 400, data: { message: "Password must be at least 8 characters and include uppercase, lowercase, and a number." } };
            }
            updatedDoctor.password_hash = await hashPassword(body.password);
        }

        doctors[index] = updatedDoctor;
        await window.HMS_DB.saveDoctors(doctors);
        await writeAuditLog('UPDATE_DOCTOR', 'doctor', updatedDoctor.id, user, { email, status: updatedDoctor.status });
        return { status: 200, data: { message: "Doctor account updated.", doctor: publicUser(updatedDoctor, 'doctor') } };
    };

    routes['GET /api/doctors/:id/slots'] = async (body, user, params, urlParts) => {
        const doctorIdentity = getDoctorIdentity(urlParts[3]);
        const doctorId = doctorIdentity.canonicalId;
        const date = normalizeDate(params.date);

        if (!date) {
            return { status: 400, data: { message: "Date parameter is required." } };
        }

        const availabilities = getAvailability();
        const docAvail = availabilities.find(a => availabilityMatchesDoctor(a, doctorIdentity) && normalizeDate(a.date) === date);

        if (!docAvail) {
            return { status: 200, data: { available: false, slots: [], message: "Doctor has not set availability for this date." } };
        }

        const startMin = timeToMinutes(docAvail.start_time);
        const endMin = timeToMinutes(docAvail.end_time);
        const slotDuration = 30;

        const appointments = getAppointments();
        const bookedSlots = appointments
            .filter(app => appointmentMatchesDoctor(app, doctorIdentity) && normalizeDate(app.appointment_date) === date && (app.status === 'Scheduled' || app.status === 'Completed'))
            .map(app => app.slot_time);

        const slots = [];
        const todayStr = formatDateInputValue(new Date());
        const now = new Date();
        const currentTimeInMinutes = now.getHours() * 60 + now.getMinutes();

        for (let time = startMin; time < endMin; time += slotDuration) {
            const slotStart24 = minutesToTime(time);
            const slotEnd24 = minutesToTime(time + slotDuration);
            const label = `${formatAMPM(slotStart24)} - ${formatAMPM(slotEnd24)}`;

            let isPast = false;
            if (date === todayStr) {
                isPast = time <= currentTimeInMinutes;
            } else if (date < todayStr) {
                isPast = true;
            }

            slots.push({
                time: slotStart24,
                label: label,
                booked: bookedSlots.includes(slotStart24),
                isPast: isPast
            });
        }

        return {
            status: 200,
            data: {
                available: true,
                working_hours: `${formatAMPM(docAvail.start_time)} - ${formatAMPM(docAvail.end_time)}`,
                slots: slots
            }
        };
    };

    // 3. Appointment Routes
    routes['GET /api/appointments'] = async (body, user, params) => {
        if (!user) {
            return { status: 401, data: { message: "Unauthorized. Please log in." } };
        }

        const appointments = getAppointments();
        const doctors = window.HMS_DB.getDoctors();
        const patients = window.HMS_DB.getPatients();

        let filtered = [];

        if (user.role === 'patient') {
            filtered = appointments.filter(app => sameId(app.patient_id, user.id));
        } else if (user.role === 'doctor') {
            const doctorIdentity = getDoctorIdentity(user.id);
            filtered = appointments.filter(app => appointmentMatchesDoctor(app, doctorIdentity));
        } else if (user.role === 'admin') {
            filtered = [...appointments];
        }

        if (params.date) {
            const requestedDate = normalizeDate(params.date);
            filtered = filtered.filter(app => normalizeDate(app.appointment_date) === requestedDate);
        }
        if (params.status) {
            filtered = filtered.filter(app => app.status === normalizeStatus(params.status));
        }

        const enriched = filtered.map(app => {
            const doc = doctors.find(d => appointmentMatchesDoctor(app, getDoctorIdentity(d.id)));
            const pat = patients.find(p => sameId(p.id, app.patient_id));
            return {
                ...app,
                doctor_name: doc ? doc.name : "Unknown Doctor",
                specialization: doc ? doc.specialization : "N/A",
                consultation_fee: doc ? doc.consultation_fee : 0,
                patient_name: pat ? pat.name : "Unknown Patient",
                patient_phone: pat ? pat.phone : "N/A",
                patient_email: pat ? pat.email : "N/A",
                medical_history: pat ? pat.medical_history : ""
            };
        });

        console.info("[CareSync] appointments query", {
            role: user.role,
            userId: user.id,
            date: normalizeDate(params.date),
            totalAppointments: appointments.length,
            returnedAppointments: enriched.length,
            doctorIdentity: user.role === 'doctor' ? getDoctorIdentity(user.id) : null,
            sourceAppointments: appointments.map(app => ({
                id: app.id,
                doctor_id: app.doctor_id,
                doctor_uid: app.doctor_uid,
                patient_id: app.patient_id,
                appointment_date: app.appointment_date,
                slot_time: app.slot_time,
                status: app.status
            })),
            returned: enriched.map(app => ({
                id: app.id,
                doctor_id: app.doctor_id,
                doctor_uid: app.doctor_uid,
                patient_id: app.patient_id,
                appointment_date: app.appointment_date,
                slot_time: app.slot_time,
                status: app.status
            }))
        });

        enriched.sort((a, b) => {
            const dateCompare = normalizeDate(a.appointment_date).localeCompare(normalizeDate(b.appointment_date));
            if (dateCompare !== 0) return dateCompare;
            return a.slot_time.localeCompare(b.slot_time);
        });

        return { status: 200, data: enriched };
    };

    routes['POST /api/appointments'] = async (body, user) => {
        if (!user) {
            return { status: 401, data: { message: "Unauthorized. Please log in." } };
        }
        if (user.role !== 'patient') {
            return { status: 403, data: { message: "Only patients can book appointments." } };
        }

        const doctor_id = normalizeId(body.doctor_id);
        const appointment_date = normalizeDate(body.appointment_date);
        const { slot_time } = body;
        if (!doctor_id || !appointment_date || !slot_time) {
            return { status: 400, data: { message: "doctor_id, appointment_date, and slot_time are required." } };
        }

        const todayStr = formatDateInputValue(new Date());
        if (appointment_date < todayStr) {
            return { status: 400, data: { message: "Cannot book appointments in the past." } };
        }

        const doctorIdentity = getDoctorIdentity(doctor_id);
        const doctor = doctorIdentity.doctor;
        if (!doctor) {
            return { status: 404, data: { message: "Doctor not found." } };
        }

        console.info("[CareSync] appointment create requested", {
            patient_id: user.id,
            requested_doctor_id: doctor_id,
            resolved_doctor_id: doctorIdentity.canonicalId,
            resolved_doctor_uid: doctorIdentity.uid,
            doctor_aliases: doctorIdentity.aliases,
            appointment_date,
            slot_time
        });

        const availabilities = getAvailability();
        const docAvail = availabilities.find(a => availabilityMatchesDoctor(a, doctorIdentity) && normalizeDate(a.date) === appointment_date);
        if (!docAvail) {
            return { status: 400, data: { message: "Doctor is not available on the selected date." } };
        }

        const slotMin = timeToMinutes(slot_time);
        const startMin = timeToMinutes(docAvail.start_time);
        const endMin = timeToMinutes(docAvail.end_time);

        if (slotMin < startMin || slotMin >= endMin) {
            return { status: 400, data: { message: "Selected time is outside doctor's hours." } };
        }

        const appointments = getAppointments();
        const alreadyBooked = appointments.some(app => 
            appointmentMatchesDoctor(app, doctorIdentity) &&
            normalizeDate(app.appointment_date) === appointment_date &&
            app.slot_time === slot_time &&
            (app.status === 'Scheduled' || app.status === 'Completed')
        );

        if (alreadyBooked) {
            return { status: 409, data: { message: "This time slot is already booked." } };
        }

        const patientOverlap = appointments.some(app => 
            sameId(app.patient_id, user.id) &&
            normalizeDate(app.appointment_date) === appointment_date &&
            app.slot_time === slot_time &&
            app.status === 'Scheduled'
        );

        if (patientOverlap) {
            return { status: 409, data: { message: "You already have an appointment scheduled at this time." } };
        }

        const doctorDuplicateOnSameDay = appointments.some(app =>
            sameId(app.patient_id, user.id) &&
            appointmentMatchesDoctor(app, doctorIdentity) &&
            normalizeDate(app.appointment_date) === appointment_date &&
            app.status === 'Scheduled'
        );

        if (doctorDuplicateOnSameDay) {
            return { status: 409, data: { message: "You already have an appointment with this doctor on this day." } };
        }

        const newId = nextNumericId(appointments);
        const newAppointment = {
            id: newId,
            doctor_id: doctorIdentity.canonicalId,
            doctor_uid: doctorIdentity.uid,
            patient_id: user.id,
            appointment_date: appointment_date,
            slot_time: slot_time,
            status: "Scheduled"
        };

        appointments.push(newAppointment);
        await window.HMS_DB.saveAppointments(appointments);

        const savedAppointments = getAppointments();
        const persistedAppointment = savedAppointments.find(app => sameId(app.id, newId));

        console.info("[CareSync] appointment stored", {
            savedPayload: newAppointment,
            persisted: persistedAppointment || null,
            persistedCount: savedAppointments.length
        });

        const patients = window.HMS_DB.getPatients();
        const patient = patients.find(p => sameId(p.id, user.id));

        return {
            status: 201,
            data: {
                message: "Appointment booked successfully!",
                appointment: newAppointment,
                notification: {
                    recipient: patient ? patient.name : "Patient",
                    phone: patient ? patient.phone : "",
                    email: patient ? patient.email : "",
                    doctor: doctor.name,
                    date: appointment_date,
                    time: formatAMPM(slot_time)
                }
            }
        };
    };

    routes['PATCH /api/appointments/:id'] = async (body, user, params, urlParts) => {
        if (!user) {
            return { status: 401, data: { message: "Unauthorized. Please log in." } };
        }

        const appointmentId = normalizeId(urlParts[3]);
        const status = normalizeStatus(body.status);

        if (!status || !['Scheduled', 'Completed', 'Cancelled', 'No-show'].includes(status)) {
            return { status: 400, data: { message: "Valid status is required." } };
        }

        const appointments = getAppointments();
        const appIndex = appointments.findIndex(app => sameId(app.id, appointmentId));

        if (appIndex === -1) {
            return { status: 404, data: { message: "Appointment not found." } };
        }

        const appointment = appointments[appIndex];

        if (user.role === 'patient') {
            if (!sameId(appointment.patient_id, user.id)) {
                return { status: 403, data: { message: "Access denied." } };
            }
            if (status !== 'Cancelled') {
                return { status: 403, data: { message: "Patients can only cancel appointments." } };
            }
        } else if (user.role === 'doctor') {
            const doctorIdentity = getDoctorIdentity(user.id);
            if (!appointmentMatchesDoctor(appointment, doctorIdentity)) {
                return { status: 403, data: { message: "Access denied." } };
            }
        }

        appointment.status = normalizeStatus(status);
        await window.HMS_DB.saveAppointments(appointments);

        const doctors = window.HMS_DB.getDoctors();
        const patients = window.HMS_DB.getPatients();
        const doc = doctors.find(d => appointmentMatchesDoctor(appointment, getDoctorIdentity(d.id)));
        const pat = patients.find(p => sameId(p.id, appointment.patient_id));

        return {
            status: 200,
            data: {
                message: `Appointment status updated to ${status}.`,
                appointment: appointment,
                notification: {
                    action: status,
                    recipient: pat ? pat.name : "Patient",
                    phone: pat ? pat.phone : "",
                    email: pat ? pat.email : "",
                    doctor: doc ? doc.name : "Doctor",
                    date: appointment.appointment_date,
                    time: formatAMPM(appointment.slot_time)
                }
            }
        };
    };

    // 4. Availability Routes
    routes['POST /api/doctor/availability'] = async (body, user) => {
        if (!user) {
            return { status: 401, data: { message: "Unauthorized." } };
        }

        let doctorId = normalizeId(body.doctor_id);
        if (user.role === 'doctor') {
            doctorId = getDoctorIdentity(user.id).canonicalId;
        } else if (user.role !== 'admin') {
            return { status: 403, data: { message: "Access Denied." } };
        }

        const doctorIdentity = getDoctorIdentity(doctorId);
        doctorId = doctorIdentity.canonicalId;

        const date = normalizeDate(body.date);
        const { start_time, end_time } = body;
        if (!doctorId || !date || !start_time || !end_time) {
            return { status: 400, data: { message: "Required fields missing." } };
        }

        const todayStr = formatDateInputValue(new Date());
        if (date < todayStr) {
            return { status: 400, data: { message: "Cannot set availability for past dates." } };
        }

        if (timeToMinutes(start_time) >= timeToMinutes(end_time)) {
            return { status: 400, data: { message: "Start time must be before end time." } };
        }

        const availabilities = getAvailability();
        const existingIdx = availabilities.findIndex(a => availabilityMatchesDoctor(a, doctorIdentity) && normalizeDate(a.date) === date);

        if (existingIdx !== -1) {
            availabilities[existingIdx].start_time = start_time;
            availabilities[existingIdx].end_time = end_time;
        } else {
            const newId = nextNumericId(availabilities);
            availabilities.push({
                id: newId,
                doctor_id: doctorId,
                date: date,
                start_time: start_time,
                end_time: end_time
            });
        }

        await window.HMS_DB.saveAvailability(availabilities);
        return { status: 200, data: { message: "Availability saved successfully!" } };
    };

    routes['GET /api/doctor/availability'] = async (body, user) => {
        if (!user) {
            return { status: 401, data: { message: "Unauthorized." } };
        }

        let doctorId;
        if (user.role === 'doctor') {
            doctorId = getDoctorIdentity(user.id).canonicalId;
        } else if (user.role === 'admin') {
            doctorId = normalizeId(body && body.doctor_id);
        } else {
            return { status: 403, data: { message: "Access Denied." } };
        }

        const doctorIdentity = getDoctorIdentity(doctorId);
        const availabilities = getAvailability();
        const doctorAvail = availabilities
            .filter(a => availabilityMatchesDoctor(a, doctorIdentity))
            .sort((a, b) => normalizeDate(a.date).localeCompare(normalizeDate(b.date)));

        return { status: 200, data: doctorAvail };
    };

    // 5. Admin Dashboard Reports & User Management Routes
    routes['GET /api/admin/reports'] = async (body, user) => {
        if (!user || user.role !== 'admin') {
            return { status: 403, data: { message: "Access Denied." } };
        }

        const appointments = getAppointments();
        const doctors = window.HMS_DB.getDoctors();
        const patients = window.HMS_DB.getPatients();

        const totalBookings = appointments.length;
        const activePatients = patients.length;
        const activeDoctors = doctors.length;

        const breakdown = { Scheduled: 0, Completed: 0, Cancelled: 0, 'No-show': 0 };

        appointments.forEach(app => {
            if (breakdown[app.status] !== undefined) {
                breakdown[app.status]++;
            }
        });

        let totalRevenue = 0;
        appointments.forEach(app => {
            if (app.status === 'Completed' || app.status === 'Scheduled') {
                const doc = doctors.find(d => appointmentMatchesDoctor(app, getDoctorIdentity(d.id)));
                if (doc) totalRevenue += doc.consultation_fee;
            }
        });

        const dailyTrends = {};
        const today = new Date();
        for (let i = -3; i <= 3; i++) {
            const d = new Date(today);
            d.setDate(today.getDate() + i);
            const dateStr = formatDateInputValue(d);
            dailyTrends[dateStr] = 0;
        }

        appointments.forEach(app => {
            if (dailyTrends[app.appointment_date] !== undefined) {
                dailyTrends[app.appointment_date]++;
            }
        });

        const dailyTrendsArray = Object.keys(dailyTrends).map(date => ({
            date: date,
            bookings: dailyTrends[date]
        }));

        const doctorRankings = doctors.map(doc => {
            const doctorIdentity = getDoctorIdentity(doc.id);
            const count = appointments.filter(app => appointmentMatchesDoctor(app, doctorIdentity)).length;
            const completed = appointments.filter(app => appointmentMatchesDoctor(app, doctorIdentity) && app.status === 'Completed').length;
            return {
                name: doc.name,
                specialization: doc.specialization,
                total_bookings: count,
                completed_bookings: completed,
                revenue: completed * doc.consultation_fee
            };
        });
        doctorRankings.sort((a, b) => b.total_bookings - a.total_bookings);

        return {
            status: 200,
            data: {
                stats: {
                    total_bookings: totalBookings,
                    active_patients: activePatients,
                    active_doctors: activeDoctors,
                    total_revenue: totalRevenue,
                    cancellation_rate: totalBookings ? Math.round((breakdown.Cancelled / totalBookings) * 100) : 0
                },
                status_breakdown: breakdown,
                daily_trends: dailyTrendsArray,
                doctor_performance: doctorRankings
            }
        };
    };

    routes['GET /api/admins'] = async (body, user) => {
        const superAdminError = assertSuperAdmin(user);
        if (superAdminError) return superAdminError;
        const admins = window.HMS_DB.getAdmins().map(admin => publicUser({ ...admin, admin_role: getAdminRole(admin) }, 'admin'));
        return { status: 200, data: admins };
    };

    routes['POST /api/admins'] = async (body, user) => {
        const superAdminError = assertSuperAdmin(user);
        if (superAdminError) return superAdminError;

        const required = ['name', 'email', 'phone', 'admin_role', 'password'];
        const missing = required.filter(field => !body[field]);
        if (missing.length) {
            return { status: 400, data: { message: `Missing required fields: ${missing.join(', ')}` } };
        }
        if (!isStrongPassword(body.password)) {
            return { status: 400, data: { message: "Password must be at least 8 characters and include uppercase, lowercase, and a number." } };
        }

        const admins = window.HMS_DB.getAdmins();
        const email = String(body.email).trim().toLowerCase();
        if (admins.some(admin => admin.email && admin.email.toLowerCase() === email)) {
            return { status: 409, data: { message: "Admin email already exists." } };
        }

        const timestamp = nowIso();
        const newAdmin = {
            id: nextNumericId(admins),
            name: String(body.name).trim(),
            email,
            phone: String(body.phone).trim(),
            admin_role: normalizeAdminRole(body.admin_role),
            profile_picture: body.profile_picture || "",
            avatar: body.profile_picture || "",
            status: normalizeAccountStatus(body.status),
            password_hash: await hashPassword(body.password),
            created_at: timestamp,
            updated_at: timestamp
        };

        admins.push(newAdmin);
        await window.HMS_DB.saveAdmins(admins);
        await writeAuditLog('CREATE_ADMIN', 'admin', newAdmin.id, user, { email, admin_role: newAdmin.admin_role });
        return {
            status: 201,
            data: {
                message: "Admin account created. Share the invitation details securely.",
                admin: publicUser({ ...newAdmin, admin_role: getAdminRole(newAdmin) }, 'admin'),
                email_delivery: "Email service is not configured in the static app; invitation is ready for manual delivery."
            }
        };
    };

    routes['GET /api/admins/:id'] = async (body, user, params, urlParts) => {
        const superAdminError = assertSuperAdmin(user);
        if (superAdminError) return superAdminError;
        const adminId = normalizeId(urlParts[3]);
        const admin = window.HMS_DB.getAdmins().find(item => sameId(item.id, adminId));
        if (!admin) {
            return { status: 404, data: { message: "Admin not found." } };
        }
        return { status: 200, data: publicUser({ ...admin, admin_role: getAdminRole(admin) }, 'admin') };
    };

    routes['PUT /api/admins/:id'] = async (body, user, params, urlParts) => {
        const superAdminError = assertSuperAdmin(user);
        if (superAdminError) return superAdminError;

        const adminId = normalizeId(urlParts[3]);
        const admins = window.HMS_DB.getAdmins();
        const index = admins.findIndex(admin => sameId(admin.id, adminId));
        if (index === -1) {
            return { status: 404, data: { message: "Admin not found." } };
        }

        const email = body.email ? String(body.email).trim().toLowerCase() : admins[index].email;
        if (admins.some(admin => !sameId(admin.id, adminId) && admin.email && admin.email.toLowerCase() === email)) {
            return { status: 409, data: { message: "Admin email already exists." } };
        }

        const updatedAdmin = {
            ...admins[index],
            name: body.name ?? admins[index].name,
            email,
            phone: body.phone ?? admins[index].phone,
            admin_role: normalizeAdminRole(body.admin_role || getAdminRole(admins[index])),
            profile_picture: body.profile_picture ?? admins[index].profile_picture,
            avatar: body.profile_picture ?? admins[index].avatar,
            status: normalizeAccountStatus(body.status || admins[index].status),
            updated_at: nowIso()
        };
        if (body.password) {
            if (!isStrongPassword(body.password)) {
                return { status: 400, data: { message: "Password must be at least 8 characters and include uppercase, lowercase, and a number." } };
            }
            updatedAdmin.password_hash = await hashPassword(body.password);
        }

        admins[index] = updatedAdmin;
        await window.HMS_DB.saveAdmins(admins);
        await writeAuditLog('UPDATE_ADMIN', 'admin', updatedAdmin.id, user, { email, admin_role: updatedAdmin.admin_role, status: updatedAdmin.status });
        return { status: 200, data: { message: "Admin account updated.", admin: publicUser({ ...updatedAdmin, admin_role: getAdminRole(updatedAdmin) }, 'admin') } };
    };

    routes['DELETE /api/admins/:id'] = async (body, user, params, urlParts) => {
        const superAdminError = assertSuperAdmin(user);
        if (superAdminError) return superAdminError;

        const adminId = normalizeId(urlParts[3]);
        if (sameId(adminId, user.id)) {
            return { status: 400, data: { message: "You cannot delete your own admin account." } };
        }

        const admins = window.HMS_DB.getAdmins();
        const admin = admins.find(item => sameId(item.id, adminId));
        if (!admin) {
            return { status: 404, data: { message: "Admin not found." } };
        }

        await window.HMS_DB.saveAdmins(admins.filter(item => !sameId(item.id, adminId)));
        await writeAuditLog('DELETE_ADMIN', 'admin', adminId, user, { email: admin.email });
        return { status: 200, data: { message: "Admin account deleted." } };
    };

    routes['GET /api/admin/db'] = async (body, user) => {
        if (!user || user.role !== 'admin') {
            return { status: 403, data: { message: "Access Denied." } };
        }

        return {
            status: 200,
            data: {
                doctors: window.HMS_DB.getDoctors(),
                patients: window.HMS_DB.getPatients(),
                appointments: getAppointments(),
                availability: getAvailability(),
                admins: window.HMS_DB.getAdmins().map(admin => publicUser({ ...admin, admin_role: getAdminRole(admin) }, 'admin')),
                audit_logs: window.HMS_DB.getAuditLogs ? window.HMS_DB.getAuditLogs() : []
            }
        };
    };

    routes['POST /api/admin/doctors'] = async (body, user) => {
        return routes['POST /api/doctors'](body, user);
    };

    routes['DELETE /api/doctors/:id'] = async (body, user, params, urlParts) => {
        if (!user || user.role !== 'admin') {
            return { status: 403, data: { message: "Access Denied." } };
        }

        const doctorId = normalizeId(urlParts[3]);
        const doctors = window.HMS_DB.getDoctors();
        const doctorIdentity = getDoctorIdentity(doctorId);
        const exists = Boolean(doctorIdentity.doctor);

        if (!exists) {
            return { status: 404, data: { message: "Doctor not found." } };
        }

        const updated = doctors.filter(d => !sameId(d.id, doctorIdentity.canonicalId));
        await window.HMS_DB.saveDoctors(updated);

        const appointments = getAppointments();
        const updatedAppointments = appointments.map(app => {
            if (appointmentMatchesDoctor(app, doctorIdentity) && app.status === 'Scheduled') {
                return { ...app, status: 'Cancelled' };
            }
            return app;
        });
        await window.HMS_DB.saveAppointments(updatedAppointments);
        await writeAuditLog('DELETE_DOCTOR', 'doctor', doctorIdentity.canonicalId, user, { email: doctorIdentity.doctor.email });

        return { status: 200, data: { message: "Doctor removed and associated appointments cancelled." } };
    };

    routes['DELETE /api/admin/doctors/:id'] = async (body, user, params, urlParts) => {
        return routes['DELETE /api/doctors/:id'](body, user, params, ['','api','doctors',urlParts[4]]);
    };

    routes['DELETE /api/admin/patients/:id'] = async (body, user, params, urlParts) => {
        if (!user || user.role !== 'admin') {
            return { status: 403, data: { message: "Access Denied." } };
        }

        const patientId = normalizeId(urlParts[4]);
        const patients = window.HMS_DB.getPatients();
        const exists = patients.some(p => sameId(p.id, patientId));

        if (!exists) {
            return { status: 404, data: { message: "Patient not found." } };
        }

        const updated = patients.filter(p => !sameId(p.id, patientId));
        await window.HMS_DB.savePatients(updated);

        const appointments = getAppointments();
        const updatedAppointments = appointments.map(app => {
            if (sameId(app.patient_id, patientId) && app.status === 'Scheduled') {
                return { ...app, status: 'Cancelled' };
            }
            return app;
        });
        await window.HMS_DB.saveAppointments(updatedAppointments);

        return { status: 200, data: { message: "Patient removed and associated appointments cancelled." } };
    };

    // Core fetch-compatible API dispatcher
    window.apiFetch = async function(url, options = {}) {
        // Safe check: await Firestore cache init to prevent race conditions
        if (window.HMS_DB && typeof window.HMS_DB.waitReady === 'function') {
            await window.HMS_DB.waitReady();
        }

        const method = options.method || 'GET';
        const headers = options.headers || {};
        const body = options.body ? JSON.parse(options.body) : null;
        const user = getAuthenticatedUser(headers);

        const [pathOnly] = url.split('?');
        const params = parseQueryParams(url);
        const urlParts = pathOnly.split('/');

        let matchedHandler = null;
        const exactRouteName = `${method} ${pathOnly}`;
        if (routes[exactRouteName]) {
            matchedHandler = routes[exactRouteName];
        } else {
            Object.keys(routes).forEach(route => {
                const [routeMethod, routePath] = route.split(' ');
                if (routeMethod !== method) return;

                const routeParts = routePath.split('/');
                if (routeParts.length !== urlParts.length) return;

                let isMatch = true;
                for (let i = 0; i < routeParts.length; i++) {
                    if (routeParts[i].startsWith(':')) {
                        continue;
                    }
                    if (routeParts[i] !== urlParts[i]) {
                        isMatch = false;
                        break;
                    }
                }
                if (isMatch) {
                    matchedHandler = routes[route];
                }
            });
        }

        if (matchedHandler) {
            try {
                const result = await matchedHandler(body, user, params, urlParts);
                return {
                    status: result.status,
                    ok: result.status >= 200 && result.status < 300,
                    json: () => Promise.resolve(result.data)
                };
            } catch (err) {
                console.error("Router Execution Error:", err);
                return {
                    status: 500,
                    ok: false,
                    json: () => Promise.resolve({ message: "Internal API Error: " + err.message })
                };
            }
        }

        console.warn(`API Route Not Found: ${method} ${url}`);
        return {
            status: 404,
            ok: false,
            json: () => Promise.resolve({ message: `API route not found: ${method} ${url}` })
        };
    };
})();
export { };
