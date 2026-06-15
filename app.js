/**
 * app.js
 * Refactored Frontend Controller using Firebase.
 * Tracks auth states, listens to Firestore collection updates,
 * and updates UI components reactively.
 */

import { auth } from "./firebase-config.js";
import { 
    signOut, 
    onAuthStateChanged 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

import { initHomePage } from "./home.js";

// Side-effect imports initialize Firestore sync cache and API adapter
import "./db.js";
import "./server.js";

// 1. App State
const State = {
    currentUser: null,
    token: null,
    activeRole: 'patient',
    activeTab: '',
    doctorsList: [],
    activeSpecialtyFilter: 'All',
    selectedBookingDoctor: null,
    selectedBookingDate: null,
    selectedBookingSlot: null,
    activeDbTable: 'doctors',
    editingDoctorId: null,
    editingAdminId: null
};

// 2. Auth State Observer Lifecycle
onAuthStateChanged(auth, (firebaseUser) => {
    const savedToken = localStorage.getItem('hms_token');
    const savedUser = localStorage.getItem('hms_user');

    if (firebaseUser) {
        // User logged in, load details from localStorage session cache
        if (savedToken && savedUser) {
            State.token = savedToken;
            State.currentUser = JSON.parse(savedUser);
            State.activeRole = State.currentUser.role;
            showDashboard();
        } else {
            showHomePage(true);
        }
    } else if (savedToken && savedUser) {
        State.token = savedToken;
        State.currentUser = JSON.parse(savedUser);
        State.activeRole = State.currentUser.role;
        showDashboard();
    } else {
        showHomePage(true);
    }
});

// Initial Setup
document.addEventListener('DOMContentLoaded', () => {
    const savedTheme = localStorage.getItem('hms_theme') || 'light';
    document.documentElement.setAttribute('data-theme', savedTheme);
    updateThemeIcon(savedTheme);
});

// Listen to Firestore real-time collection changes from db.js and refresh active tabs
window.addEventListener('hms-db-update', (event) => {
    const table = event.detail.table;
    
    // Auto-refresh relevant tabs when cloud data changes
    if (table === 'appointments') {
        if (State.activeTab === 'patient-appointments') loadPatientAppointments();
        if (State.activeTab === 'doctor-schedule') {
            // Ensure the date input has a value (race-condition guard)
            const agendaInput = document.getElementById('doctor-agenda-date');
            if (agendaInput && !agendaInput.value) {
                agendaInput.value = formatDateInputValue(new Date());
            }
            loadDoctorSchedule();
        }
        if (State.activeTab === 'admin-dashboard') loadAdminDashboard();
    }
    if (table === 'doctors') {
        if (State.activeTab === 'patient-doctors') loadDoctors();
        if (State.activeTab === 'admin-doctors') loadAdminDoctorsTable();
    }
    if (table === 'admins' && State.activeTab === 'admin-users') {
        loadAdminUsersTable();
    }
    if (table === 'availability' && State.activeTab === 'doctor-availability') {
        loadDoctorAvailabilities();
    }
    if (State.activeTab === 'admin-db' && State.activeDbTable === table) {
        viewDBTable(table);
    }
});


// 3. UI Screen Controllers

/**
 * showHomePage(show)
 * Controls the three-screen routing:
 *   show=true  → show landing page, hide auth + dashboard
 *   show=false → show auth/login screen, hide home + dashboard
 */
function showHomePage(show) {
    const homePage = document.getElementById('home-page');
    const authScreen = document.getElementById('auth-screen');
    const dashScreen = document.getElementById('dashboard-screen');

    if (show) {
        // Show landing page
        homePage.classList.add('visible');
        authScreen.style.display = 'none';
        dashScreen.style.display = 'none';
        window.scrollTo(0, 0);
    } else {
        // Show login screen
        homePage.classList.remove('visible');
        authScreen.style.display = 'flex';
        dashScreen.style.display = 'none';
        switchAuthRole(State.activeRole);
    }
}

function showAuthScreen() {
    document.getElementById('home-page').classList.remove('visible');
    document.getElementById('auth-screen').style.display = 'flex';
    document.getElementById('dashboard-screen').style.display = 'none';
    switchAuthRole(State.activeRole);
}

function showDashboard() {
    document.getElementById('home-page').classList.remove('visible');
    document.getElementById('auth-screen').style.display = 'none';
    document.getElementById('dashboard-screen').style.display = 'flex';
    
    document.getElementById('profile-name').textContent = State.currentUser.name;
    document.getElementById('profile-email').textContent = State.currentUser.email;
    
    const initials = State.currentUser.name
        .split(' ')
        .map(n => n[0])
        .join('')
        .toUpperCase()
        .substring(0, 2);
    document.getElementById('profile-initials').textContent = initials;

    const badge = document.getElementById('role-indicator-badge');
    badge.className = `role-badge ${State.activeRole}`;
    badge.textContent = State.activeRole;

    updateNavigationForRole();

    // Default Tab Routing
    if (!State.activeTab) {
        if (State.activeRole === 'patient') {
            switchTab('patient-doctors');
        } else if (State.activeRole === 'doctor') {
            const todayStr = formatDateInputValue(new Date());
            document.getElementById('doctor-agenda-date').value = todayStr;
            document.getElementById('avail-date').value = todayStr;
            switchTab('doctor-schedule');
        } else if (State.activeRole === 'admin') {
            switchTab(State.currentUser.admin_role === 'Super Admin' ? 'admin-users' : 'admin-dashboard');
        }
    } else {
        // If tab was already set, just reload it
        switchTab(State.activeTab);
    }
}

function updateNavigationForRole() {
    document.querySelectorAll('.patient-nav').forEach(el => el.style.display = 'none');
    document.querySelectorAll('.doctor-nav').forEach(el => el.style.display = 'none');
    document.querySelectorAll('.admin-nav').forEach(el => el.style.display = 'none');

    if (State.activeRole === 'patient') {
        document.querySelectorAll('.patient-nav').forEach(el => el.style.display = 'block');
    } else if (State.activeRole === 'doctor') {
        document.querySelectorAll('.doctor-nav').forEach(el => el.style.display = 'block');
    } else if (State.activeRole === 'admin') {
        document.querySelectorAll('.admin-nav').forEach(el => el.style.display = 'block');
    }
}

// 4. Tab Navigator
function switchTab(tabId) {
    if (!State.currentUser || !State.token) {
        showAuthScreen();
        return;
    }
    State.activeTab = tabId;

    document.querySelectorAll('.nav-item').forEach(item => item.classList.remove('active'));
    document.querySelectorAll('.tab-pane').forEach(pane => pane.classList.remove('active'));

    const navItem = document.querySelector(`.nav-item[data-tab="${tabId}"]`);
    if (navItem) navItem.classList.add('active');

    const pane = document.getElementById(`${tabId}-tab`);
    if (pane) pane.classList.add('active');

    const headerTitle = document.getElementById('active-tab-title');
    const tabTitles = {
        'patient-doctors': 'Find Doctors',
        'patient-appointments': 'My Scheduled Visits',
        'doctor-schedule': 'Daily Practice Agenda',
        'doctor-availability': 'Manage Shift Availability',
        'admin-dashboard': 'Operational Analytics',
        'admin-doctors': 'Hospital Medical Registry',
        'admin-users': 'Admin Account Management',
        'admin-db': 'Relational Schema Browser'
    };
    headerTitle.textContent = tabTitles[tabId] || 'Dashboard';

    if (tabId === 'patient-doctors') {
        loadDoctors();
    } else if (tabId === 'patient-appointments') {
        loadPatientAppointments();
    } else if (tabId === 'doctor-schedule') {
        loadDoctorSchedule();
    } else if (tabId === 'doctor-availability') {
        loadDoctorAvailabilities();
    } else if (tabId === 'admin-dashboard') {
        loadAdminDashboard();
    } else if (tabId === 'admin-doctors') {
        loadAdminDoctorsTable();
    } else if (tabId === 'admin-users') {
        loadAdminUsersTable();
    } else if (tabId === 'admin-db') {
        viewDBTable(State.activeDbTable);
    }
}

// 5. Auth Handlers
function switchAuthRole(role) {
    State.activeRole = role;
    document.querySelectorAll('.auth-tab').forEach(btn => {
        btn.classList.remove('active');
        if (btn.getAttribute('data-role') === role) {
            btn.classList.add('active');
        }
    });

    const regLink = document.getElementById('register-toggle-text');
    if (role === 'patient') {
        regLink.style.display = 'block';
    } else {
        regLink.style.display = 'none';
        toggleAuthForm('login');
    }

    document.getElementById('login-email').value = '';
    document.getElementById('login-password').value = '';
}

function toggleAuthForm(type) {
    if (type === 'register') {
        document.getElementById('login-form').style.display = 'none';
        document.getElementById('register-form').style.display = 'block';
    } else {
        document.getElementById('login-form').style.display = 'block';
        document.getElementById('register-form').style.display = 'none';
    }
}

async function handleLogin(event) {
    event.preventDefault();
    const email = document.getElementById('login-email').value;
    const password = document.getElementById('login-password').value;

    try {
        const res = await window.apiFetch('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ email, password, role: State.activeRole })
        });
        const data = await res.json();

        if (res.ok) {
            localStorage.setItem('hms_token', data.token);
            localStorage.setItem('hms_user', JSON.stringify(data.user));
            // Explicitly update State and show dashboard — avoids race with onAuthStateChanged
            State.token = data.token;
            State.currentUser = data.user;
            State.activeRole = data.user.role;
            State.activeTab = '';
            showDashboard();
            showToast("Welcome Back!", `Successfully logged in as ${data.user.name}.`, "success");
        } else {
            showToast("Login Failed", data.message, "error");
        }
    } catch (e) {
        showToast("Error", "Server connection timed out.", "error");
    }
}

async function handleRegister(event) {
    event.preventDefault();
    const name = document.getElementById('reg-name').value;
    const email = document.getElementById('reg-email').value;
    const phone = document.getElementById('reg-phone').value;
    const password = document.getElementById('reg-password').value;
    const medical_history = document.getElementById('reg-history').value;

    try {
        const res = await window.apiFetch('/api/auth/register', {
            method: 'POST',
            body: JSON.stringify({ name, email, phone, password, medical_history })
        });
        const data = await res.json();

        if (res.ok) {
            localStorage.setItem('hms_token', data.token);
            localStorage.setItem('hms_user', JSON.stringify(data.user));
            State.token = data.token;
            State.currentUser = data.user;
            State.activeRole = data.user.role;
            State.activeTab = '';
            showDashboard();
            showToast("Account Created", "Successfully registered!", "success");
            
            document.getElementById('reg-name').value = '';
            document.getElementById('reg-email').value = '';
            document.getElementById('reg-phone').value = '';
            document.getElementById('reg-password').value = '';
            document.getElementById('reg-history').value = '';
        } else {
            showToast("Registration Error", data.message, "error");
        }
    } catch (e) {
        showToast("Error", "Server connection timed out.", "error");
    }
}

async function handleLogout() {
    try {
        const tokenToRevoke = State.token;

        // Clear all auth data from state immediately
        State.currentUser = null;
        State.token = null;
        State.activeTab = '';

        // Clear storage
        localStorage.removeItem('hms_token');
        localStorage.removeItem('hms_user');
        sessionStorage.removeItem('hms_token');
        sessionStorage.removeItem('hms_user');
        sessionStorage.clear();

        // Clear cookies
        document.cookie.split(";").forEach((c) => {
            document.cookie = c
                .replace(/^ +/, "")
                .replace(/=.*/, "=;expires=" + new Date().toUTCString() + ";path=/");
        });

        // Trigger UI change immediately — redirect to home page
        showHomePage(true);
        showToast("Logged Out", "Logged out successfully", "success");

        // Perform backend and Firebase logout (non-blocking errors)
        if (tokenToRevoke) {
            try {
                await window.apiFetch('/api/auth/logout', {
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${tokenToRevoke}` }
                });
            } catch (apiErr) {
                console.warn("API logout call failed:", apiErr);
            }
        }

        try {
            await signOut(auth);
        } catch (authErr) {
            console.warn("Firebase Auth signOut failed:", authErr);
        }
    } catch (err) {
        showToast("Logout Error", err.message, "error");
        showHomePage(true);
    }
}

// 6. Data Loaders

async function loadDoctors() {
    const grid = document.getElementById('doctors-list-grid');
    grid.innerHTML = Array(3).fill(0).map(() => `
        <div class="card skeleton" style="height: 220px;"></div>
    `).join('');

    try {
        const res = await window.apiFetch('/api/doctors');
        const data = await res.json();

        if (res.ok) {
            State.doctorsList = data;
            renderSpecialtyTags();
            filterDoctors();
        } else {
            showToast("Error loading doctors", data.message, "error");
        }
    } catch (e) {
        showToast("Error", "Could not fetch medical staff directory.", "error");
    }
}

function renderSpecialtyTags() {
    const container = document.getElementById('specialty-tags-container');
    const specialties = ['All', ...new Set(State.doctorsList.map(d => d.specialization))];
    
    container.innerHTML = specialties.map(spec => `
        <button class="specialty-tag ${State.activeSpecialtyFilter === spec ? 'active' : ''}" 
                onclick="setSpecialtyFilter('${spec}')">
            ${spec}
        </button>
    `).join('');
}

function setSpecialtyFilter(spec) {
    State.activeSpecialtyFilter = spec;
    renderSpecialtyTags();
    filterDoctors();
}

function filterDoctors() {
    const searchVal = document.getElementById('doc-search').value.toLowerCase();
    const grid = document.getElementById('doctors-list-grid');
    
    let filtered = State.doctorsList;

    if (State.activeSpecialtyFilter !== 'All') {
        filtered = filtered.filter(d => d.specialization === State.activeSpecialtyFilter);
    }

    if (searchVal) {
        filtered = filtered.filter(d => 
            d.name.toLowerCase().includes(searchVal) || 
            d.specialization.toLowerCase().includes(searchVal)
        );
    }

    if (filtered.length === 0) {
        grid.innerHTML = `
            <div style="grid-column: 1/-1; text-align: center; padding: 40px; color: var(--text-muted);">
                <p style="font-size: 16px; font-weight: 600;">No doctors available.</p>
                <p class="subtitle">Try clearing filters or contact the hospital administrator to add staff records.</p>
            </div>
        `;
        return;
    }

    grid.innerHTML = filtered.map(doc => `
        <div class="card doctor-card">
            <div class="doctor-card-header">
                ${renderDoctorAvatar(doc)}
                <div class="doctor-info-main">
                    <h3 class="doc-name">${doc.name}</h3>
                    <span class="doc-spec">${doc.specialization}</span>
                    <span class="doc-exp">${doc.experience} Years Experience</span>
                </div>
            </div>
            <p class="doctor-bio">${doc.bio}</p>
            <div class="doctor-card-footer">
                <div class="doc-fee">
                    <span class="fee-label">Consultation Fee</span>
                    <span class="fee-val">₹${doc.consultation_fee}</span>
                </div>
                <button class="btn btn-primary" onclick='openBookingModal(${JSON.stringify(doc.id)})'>
                    Book Slots
                </button>
            </div>
        </div>
    `).join('');
}

function renderDoctorAvatar(doc, style = '') {
    if (doc.avatar) {
        return `<img class="doctor-avatar-img" src="${doc.avatar}" alt="${doc.name}" style="${style}">`;
    }

    const initials = (doc.name || 'DR')
        .split(' ')
        .map(part => part[0])
        .join('')
        .toUpperCase()
        .substring(0, 2);

    return `<div class="doctor-avatar-img" style="display:flex; ${style} align-items:center; justify-content:center; background:var(--primary-light); color:var(--primary); font-weight:700;">${initials}</div>`;
}

async function loadPatientAppointments() {
    const container = document.getElementById('patient-appointments-list');
    container.innerHTML = Array(2).fill(0).map(() => `
        <div class="card skeleton" style="height: 80px; margin-bottom: 16px;"></div>
    `).join('');

    try {
        const res = await window.apiFetch('/api/appointments', {
            headers: { 'Authorization': `Bearer ${State.token}` }
        });
        const data = await res.json();

        if (res.ok) {
            if (data.length === 0) {
                container.innerHTML = `
                    <div class="card" style="text-align: center; padding: 40px; color: var(--text-muted);">
                        <p style="font-size: 16px; font-weight: 600;">No appointments found.</p>
                        <p class="subtitle">Search the doctor registry and book your first slot!</p>
                    </div>
                `;
                return;
            }

            container.innerHTML = data.map(app => {
                const dateObj = parseDateForDisplay(app.appointment_date);
                const month = dateObj.toLocaleString('en-US', { month: 'short' });
                const day = dateObj.getDate();
                const statusClass = app.status.toLowerCase().replace(' ', '-');
                
                let actionBtn = '';
                if (app.status === 'Scheduled') {
                    actionBtn = `
                        <button class="btn btn-danger" onclick='cancelAppointment(${JSON.stringify(app.id)})'>
                            Cancel Visit
                        </button>
                    `;
                }

                return `
                    <div class="appointment-item">
                        <div class="appointment-date-badge">
                            <span class="app-month">${month}</span>
                            <span class="app-day">${day}</span>
                            <span class="app-time">${formatAMPM(app.slot_time)}</span>
                        </div>
                        <div class="appointment-info">
                            <h3 class="app-doc-name">${app.doctor_name}</h3>
                            <p class="app-patient-info">${app.specialization} • Fee: ₹${app.consultation_fee}</p>
                        </div>
                        <div class="appointment-actions">
                            <span class="status-badge ${statusClass}">${app.status}</span>
                            ${actionBtn}
                        </div>
                    </div>
                `;
            }).join('');
        } else {
            showToast("Error loading appointments", data.message, "error");
        }
    } catch (e) {
        showToast("Error", "Could not fetch appointments.", "error");
    }
}

async function loadDoctorSchedule() {
    const agendaDate = document.getElementById('doctor-agenda-date').value;
    const container = document.getElementById('doctor-schedule-list');
    
    if (!agendaDate) return;

    console.info("[CareSync] doctor schedule fetch", {
        doctorId: State.currentUser?.id,
        date: agendaDate
    });

    container.innerHTML = Array(2).fill(0).map(() => `
        <div class="card skeleton" style="height: 80px; margin-bottom: 16px;"></div>
    `).join('');

    try {
        const res = await window.apiFetch(`/api/appointments?date=${agendaDate}`, {
            headers: { 'Authorization': `Bearer ${State.token}` }
        });
        const data = await res.json();
        console.info("[CareSync] doctor schedule result", {
            doctorId: State.currentUser?.id,
            date: agendaDate,
            count: Array.isArray(data) ? data.length : 0,
            appointments: Array.isArray(data) ? data.map(app => ({
                id: app.id,
                doctor_id: app.doctor_id,
                patient_id: app.patient_id,
                appointment_date: app.appointment_date,
                slot_time: app.slot_time,
                status: app.status
            })) : []
        });

        if (res.ok) {
            if (data.length === 0) {
                container.innerHTML = `
                    <div class="card" style="text-align: center; padding: 40px; color: var(--text-muted);">
                        <p style="font-size: 16px; font-weight: 600;">No appointments booked on this date.</p>
                        <p class="subtitle">Configure availability or view other dates.</p>
                    </div>
                `;
                return;
            }

            container.innerHTML = data.map(app => {
                const statusClass = app.status.toLowerCase().replace(' ', '-');
                
                let actionControls = '';
                if (app.status === 'Scheduled') {
                    actionControls = `
                        <div style="display: flex; gap: 8px;">
                            <button class="btn btn-success" onclick='updateAppointmentStatus(${JSON.stringify(app.id)}, "Completed")'>
                                Complete
                            </button>
                            <button class="btn btn-secondary" onclick='updateAppointmentStatus(${JSON.stringify(app.id)}, "No-show")'>
                                No-show
                            </button>
                            <button class="btn btn-danger" style="padding: 10px;" onclick='updateAppointmentStatus(${JSON.stringify(app.id)}, "Cancelled")' aria-label="Cancel">
                                Cancel
                            </button>
                        </div>
                    `;
                }

                return `
                    <div class="appointment-item">
                        <div class="appointment-date-badge" style="min-width: 80px;">
                            <span class="app-day" style="font-size: 16px;">${formatAMPM(app.slot_time)}</span>
                        </div>
                        <div class="appointment-info">
                            <h3 class="app-doc-name">Patient: ${app.patient_name}</h3>
                            <p class="app-patient-info">Phone: ${app.patient_phone} • History: ${app.medical_history || 'None'}</p>
                        </div>
                        <div class="appointment-actions">
                            <span class="status-badge ${statusClass}">${app.status}</span>
                            ${actionControls}
                        </div>
                    </div>
                `;
            }).join('');
        } else {
            showToast("Error loading schedule", data.message, "error");
        }
    } catch (e) {
        showToast("Error", "Could not query doctor agenda.", "error");
    }
}

async function loadDoctorAvailabilities() {
    const tbody = document.getElementById('doctor-availabilities-table-body');
    tbody.innerHTML = `<tr><td colspan="3" style="text-align: center; padding: 20px;">Loading availabilities...</td></tr>`;

    try {
        const res = await window.apiFetch('/api/doctor/availability', {
            headers: { 'Authorization': `Bearer ${State.token}` }
        });
        const availabilities = await res.json();

        if (res.ok) {
            if (availabilities.length === 0) {
                tbody.innerHTML = `<tr><td colspan="3" style="text-align: center; color: var(--text-muted); padding: 20px;">No shifts configured yet.</td></tr>`;
                return;
            }

            tbody.innerHTML = availabilities.map(avail => {
                const startMins = timeToMinutes(avail.start_time);
                const endMins = timeToMinutes(avail.end_time);
                const slotsCount = Math.floor((endMins - startMins) / 30);

                return `
                    <tr>
                        <td><strong>${avail.date}</strong></td>
                        <td>${formatAMPM(avail.start_time)} - ${formatAMPM(avail.end_time)}</td>
                        <td><span class="status-badge scheduled" style="background-color: var(--primary-light); color: var(--primary);">${slotsCount} slots</span></td>
                    </tr>
                `;
            }).join('');
        } else {
            showToast("Error loading shifts", availabilities.message, "error");
        }
    } catch (e) {
        showToast("Error", "Could not sync shift logs.", "error");
    }
}


async function handleSaveAvailability(event) {
    event.preventDefault();
    const date = document.getElementById('avail-date').value;
    const start_time = document.getElementById('avail-start').value;
    const end_time = document.getElementById('avail-end').value;

    try {
        const res = await window.apiFetch('/api/doctor/availability', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${State.token}` },
            body: JSON.stringify({ date, start_time, end_time })
        });
        const data = await res.json();

        if (res.ok) {
            showToast("Schedule Saved", "Your shift hours have been registered successfully.", "success");
            loadDoctorAvailabilities();
        } else {
            showToast("Failed to save schedule", data.message, "error");
        }
    } catch (e) {
        showToast("Error", "Communication error setting schedule.", "error");
    }
}

async function loadAdminDashboard() {
    const statsGrid = document.getElementById('admin-stats-grid');
    const breakdownList = document.getElementById('admin-breakdown-list');
    const rankingsTable = document.getElementById('admin-doc-rankings-body');
    const chartContainer = document.getElementById('trend-chart-container');

    statsGrid.innerHTML = Array(4).fill(0).map(() => `<div class="card skeleton" style="height: 100px;"></div>`).join('');
    rankingsTable.innerHTML = `<tr><td colspan="5" style="text-align:center; padding: 20px;">Fetching staff records...</td></tr>`;

    try {
        const res = await window.apiFetch('/api/admin/reports', {
            headers: { 'Authorization': `Bearer ${State.token}` }
        });
        const data = await res.json();

        if (res.ok) {
            const { stats, status_breakdown, daily_trends, doctor_performance } = data;

            statsGrid.innerHTML = `
                <div class="card stat-card">
                    <div>
                        <span class="stat-label">Total Appointments</span>
                        <div class="stat-val">${stats.total_bookings}</div>
                    </div>
                    <div class="stat-icon info">
                        <svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" x2="8" y1="13" y2="13"/><line x1="16" x2="8" y1="17" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
                    </div>
                </div>
                <div class="card stat-card">
                    <div>
                        <span class="stat-label">System Earnings</span>
                        <div class="stat-val">₹${stats.total_revenue}</div>
                    </div>
                    <div class="stat-icon success">
                        <svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" x2="12" y1="1" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
                    </div>
                </div>
                <div class="card stat-card">
                    <div>
                        <span class="stat-label">Registered Patients</span>
                        <div class="stat-val">${stats.active_patients}</div>
                    </div>
                    <div class="stat-icon primary">
                        <svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                    </div>
                </div>
                <div class="card stat-card">
                    <div>
                        <span class="stat-label">Cancellation Rate</span>
                        <div class="stat-val">${stats.cancellation_rate}%</div>
                    </div>
                    <div class="stat-icon warning">
                        <svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" x2="9" y1="9" y2="15"/><line x1="9" x2="15" y1="9" y2="15"/></svg>
                    </div>
                </div>
            `;

            const maxBookings = Math.max(...daily_trends.map(t => t.bookings), 1);
            chartContainer.innerHTML = daily_trends.map(trend => {
                const dateObj = parseDateForDisplay(trend.date);
                const dayLabel = dateObj.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' });
                const heightPercent = (trend.bookings / maxBookings) * 100;
                
                return `
                    <div class="chart-bar-wrapper">
                        <div class="chart-bar" style="height: ${heightPercent}%;">
                            <span class="chart-bar-tooltip">${trend.bookings} bookings</span>
                        </div>
                        <span class="chart-label">${dayLabel}</span>
                    </div>
                `;
            }).join('');

            const totalStatus = Object.values(status_breakdown).reduce((a,b) => a+b, 0) || 1;
            breakdownList.innerHTML = Object.entries(status_breakdown).map(([status, count]) => {
                const percent = Math.round((count / totalStatus) * 100);
                let badgeClass = 'info';
                if (status === 'Completed') badgeClass = 'success';
                if (status === 'Cancelled') badgeClass = 'error';
                if (status === 'No-show') badgeClass = 'warning';

                return `
                    <div>
                        <div style="display: flex; justify-content: space-between; font-size: 13px; font-weight: 600; margin-bottom: 4px;">
                            <span style="display: flex; align-items: center; gap: 6px;">
                                <span class="status-badge ${badgeClass.replace('info', 'scheduled')}" style="padding: 4px 8px; font-size: 10px;">${status}</span>
                            </span>
                            <span>${count} (${percent}%)</span>
                        </div>
                        <div style="height: 6px; background-color: var(--border-color); border-radius: 3px; overflow: hidden;">
                            <div style="height: 100%; width: ${percent}%; background-color: var(--${badgeClass === 'error' ? 'error' : badgeClass === 'success' ? 'success' : badgeClass === 'warning' ? 'warning' : 'primary'});"></div>
                        </div>
                    </div>
                `;
            }).join('');

            if (doctor_performance.length === 0) {
                rankingsTable.innerHTML = `<tr><td colspan="5" style="text-align:center; color: var(--text-muted);">No bookings.</td></tr>`;
            } else {
                rankingsTable.innerHTML = doctor_performance.map(row => `
                    <tr>
                        <td><strong>${row.name}</strong></td>
                        <td>${row.specialization}</td>
                        <td>${row.total_bookings}</td>
                        <td>${row.completed_bookings}</td>
                        <td><strong>₹${row.revenue}</strong></td>
                    </tr>
                `).join('');
            }
        }
    } catch (e) {
        showToast("Error", "Operational metrics sync failed.", "error");
    }
}

async function loadAdminDoctorsTableLegacy() {
    const tbody = document.getElementById('admin-doctors-table-body');
    tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; padding: 20px;">Loading doctors...</td></tr>`;

    try {
        const res = await window.apiFetch('/api/doctors');
        const data = await res.json();

        if (res.ok) {
            if (data.length === 0) {
                tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 20px;">No doctors registered.</td></tr>`;
                return;
            }

            tbody.innerHTML = data.map(doc => `
                <tr>
                    <td>
                        <div style="display: flex; align-items: center; gap: 12px;">
                            ${renderDoctorAvatar(doc, 'width:36px; height:36px; border-radius: 8px; object-fit: cover;')}
                            <strong>${doc.name}</strong>
                        </div>
                    </td>
                    <td>${doc.specialization}</td>
                    <td>${doc.experience} Years</td>
                    <td>${doc.email}</td>
                    <td>₹${doc.consultation_fee}</td>
                    <td>
                        <button class="btn btn-danger" style="padding: 6px 12px; font-size: 12px;" onclick='removeDoctor(${JSON.stringify(doc.id)})'>
                            Remove
                        </button>
                    </td>
                </tr>
            `).join('');
        }
    } catch (e) {
        showToast("Error", "Staff registry lookup failed.", "error");
    }
}

async function loadAdminDoctorsTable() {
    const tbody = document.getElementById('admin-doctors-table-body');
    tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; padding: 20px;">Loading doctors...</td></tr>`;

    try {
        const res = await window.apiFetch('/api/doctors', {
            headers: { 'Authorization': `Bearer ${State.token}` }
        });
        const data = await res.json();

        if (res.ok) {
            if (data.length === 0) {
                tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 20px;">No doctors registered.</td></tr>`;
                return;
            }

            tbody.innerHTML = data.map(doc => `
                <tr>
                    <td>
                        <div style="display: flex; align-items: center; gap: 12px;">
                            ${renderDoctorAvatar(doc, 'width:36px; height:36px; border-radius: 8px; object-fit: cover;')}
                            <div>
                                <strong>${doc.name}</strong>
                                <div style="font-size: 12px; color: var(--text-muted);">${doc.license_number || 'No license recorded'}</div>
                            </div>
                        </div>
                    </td>
                    <td>${doc.specialization}</td>
                    <td>${doc.experience || 0} Years</td>
                    <td>${doc.email}</td>
                    <td><span class="status-badge ${String(doc.status || 'Active').toLowerCase()}">${doc.status || 'Active'}</span></td>
                    <td>
                        <button class="btn btn-secondary" style="padding: 6px 12px; font-size: 12px;" onclick='openEditDoctorModal(${JSON.stringify(doc.id)})'>Edit</button>
                        <button class="btn btn-danger" style="padding: 6px 12px; font-size: 12px;" onclick='removeDoctor(${JSON.stringify(doc.id)})'>Remove</button>
                    </td>
                </tr>
            `).join('');
        } else {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--error); padding: 20px;">${data.message}</td></tr>`;
        }
    } catch (e) {
        showToast("Error", "Staff registry lookup failed.", "error");
    }
}

async function loadAdminUsersTable() {
    const tbody = document.getElementById('admin-users-table-body');
    tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; padding: 20px;">Loading admins...</td></tr>`;

    try {
        const res = await window.apiFetch('/api/admins', {
            headers: { 'Authorization': `Bearer ${State.token}` }
        });
        const data = await res.json();

        if (res.ok) {
            if (data.length === 0) {
                tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 20px;">No admin accounts found.</td></tr>`;
                return;
            }

            tbody.innerHTML = data.map(admin => `
                <tr>
                    <td>
                        <div style="display: flex; align-items: center; gap: 12px;">
                            ${renderDoctorAvatar({ name: admin.name, avatar: admin.profile_picture || admin.avatar }, 'width:36px; height:36px; border-radius: 8px; object-fit: cover;')}
                            <div>
                                <strong>${admin.name}</strong>
                                <div style="font-size: 12px; color: var(--text-muted);">${admin.email}</div>
                            </div>
                        </div>
                    </td>
                    <td>${admin.admin_role || 'Hospital Admin'}</td>
                    <td>${admin.phone || 'N/A'}</td>
                    <td><span class="status-badge ${String(admin.status || 'Active').toLowerCase()}">${admin.status || 'Active'}</span></td>
                    <td>${admin.updated_at ? new Date(admin.updated_at).toLocaleDateString() : 'N/A'}</td>
                    <td>
                        <button class="btn btn-secondary" style="padding: 6px 12px; font-size: 12px;" onclick='openEditAdminModal(${JSON.stringify(admin.id)})'>Edit</button>
                        <button class="btn btn-danger" style="padding: 6px 12px; font-size: 12px;" onclick='removeAdmin(${JSON.stringify(admin.id)})'>Delete</button>
                    </td>
                </tr>
            `).join('');
        } else {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--error); padding: 20px;">${data.message}</td></tr>`;
        }
    } catch (e) {
        showToast("Error", "Admin directory lookup failed.", "error");
    }
}

// 7. DB Explorer Viewer
async function viewDBTable(tableName) {
    State.activeDbTable = tableName;
    
    document.querySelectorAll('.db-select-btn').forEach(btn => {
        btn.classList.remove('active');
        if (btn.getAttribute('data-table') === tableName) {
            btn.classList.add('active');
        }
    });

    const tableEl = document.getElementById('db-viewer-table');
    tableEl.innerHTML = `<thead><tr><th style="text-align:center;">Synchronizing Cloud Table...</th></tr></thead>`;

    try {
        const res = await window.apiFetch('/api/admin/db', {
            headers: { 'Authorization': `Bearer ${State.token}` }
        });
        const tables = await res.json();

        if (res.ok) {
            const dataRows = tables[tableName] || [];
            
            if (dataRows.length === 0) {
                tableEl.innerHTML = `
                    <thead><tr><th>No Records</th></tr></thead>
                    <tbody><tr><td style="color:var(--text-muted); text-align:center; padding:20px;">Empty set. Firestore table holds no documents.</td></tr></tbody>
                `;
                return;
            }

            const columns = Object.keys(dataRows[0]);
            
            const headerHtml = `
                <tr>
                    ${columns.map(col => `<th>${col.toUpperCase()}</th>`).join('')}
                </tr>
            `;

            const bodyHtml = dataRows.map(row => `
                <tr>
                    ${columns.map(col => {
                        const val = row[col];
                        if (typeof val === 'object' && val !== null) {
                            return `<td><code style="font-size:11px; white-space:nowrap;">${JSON.stringify(val)}</code></td>`;
                        }
                        if (col.includes('id') && typeof val === 'number') {
                            return `<td><span class="status-badge scheduled" style="background-color: var(--border-color); color:var(--text-main); border-radius:4px; font-family:monospace; padding:2px 6px;">FK:${val}</span></td>`;
                        }
                        if (col === 'id') {
                            return `<td><strong style="font-family:monospace; color:var(--primary);">${val}</strong></td>`;
                        }
                        return `<td>${val === null || val === undefined ? 'NULL' : val}</td>`;
                    }).join('')}
                </tr>
            `).join('');

            tableEl.innerHTML = `
                <thead>${headerHtml}</thead>
                <tbody>${bodyHtml}</tbody>
            `;
        }
    } catch (e) {
        showToast("Error", "Relational database connection lost.", "error");
    }
}

// Clear database state
async function resetDatabaseState() {
    if (confirm("Caution: This will permanently clear doctor, patient, appointment, and availability records managed by this app. Continue?")) {
        showToast("Clearing Cloud DB", "Communicating with Firestore...", "info");
        try {
            await window.HMS_DB.clearAll();
            showToast("Database Cleared", "All managed Firestore collections are now empty.", "success");
            viewDBTable(State.activeDbTable);
        } catch (err) {
            showToast("Clear Failed", err.message, "error");
        }
    }
}

// 8. Actions (Booking Modals, Cancels, Completes)

async function openBookingModal(doctorId) {
    const doc = State.doctorsList.find(d => sameId(d.id, doctorId));
    if (!doc) return;

    State.selectedBookingDoctor = doc;
    State.selectedBookingDate = null;
    State.selectedBookingSlot = null;

    const bookingAvatar = document.getElementById('booking-doc-avatar');
    bookingAvatar.src = doc.avatar || '';
    bookingAvatar.style.display = doc.avatar ? 'block' : 'none';
    document.getElementById('booking-doc-name').textContent = doc.name;
    document.getElementById('booking-doc-spec').textContent = doc.specialization;
    document.getElementById('booking-doc-fee').textContent = `Consultation Fee: ₹${doc.consultation_fee}`;
    document.getElementById('confirm-booking-btn').disabled = true;

    const daysContainer = document.getElementById('booking-calendar-days');
    daysContainer.innerHTML = '';

    const today = new Date();
    for (let i = 0; i < 7; i++) {
        const d = new Date(today);
        d.setDate(today.getDate() + i);

        const dateStr = formatDateInputValue(d);
        const dayName = d.toLocaleDateString('en-US', { weekday: 'short' });
        const dateNum = d.getDate();

        const btn = document.createElement('button');
        btn.className = 'day-btn';
        btn.innerHTML = `
            <span class="day-name">${dayName}</span>
            <span class="day-date">${dateNum}</span>
        `;
        btn.onclick = () => selectBookingDate(dateStr, btn);
        daysContainer.appendChild(btn);
    }

    document.getElementById('booking-slots-grid').innerHTML = `
        <div style="grid-column:1/-1; text-align:center; color:var(--text-muted); font-size:13px; padding: 10px;">
            Please select a date from the calendar.
        </div>
    `;
    document.getElementById('slots-header-label').textContent = 'Available Slots';
    document.getElementById('booking-modal').classList.add('active');
    document.body.style.overflow = 'hidden';
}

function closeBookingModal() {
    document.getElementById('booking-modal').classList.remove('active');
    document.body.style.overflow = '';
}

async function selectBookingDate(dateStr, elem) {
    State.selectedBookingDate = dateStr;
    State.selectedBookingSlot = null;
    document.getElementById('confirm-booking-btn').disabled = true;

    document.querySelectorAll('.day-btn').forEach(btn => btn.classList.remove('active'));
    elem.classList.add('active');

    const slotsGrid = document.getElementById('booking-slots-grid');
    slotsGrid.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:10px;">Checking availability...</div>`;

    try {
        const res = await window.apiFetch(`/api/doctors/${encodeURIComponent(State.selectedBookingDoctor.id)}/slots?date=${dateStr}`);
        const data = await res.json();

        if (res.ok) {
            if (!data.available) {
                slotsGrid.innerHTML = `
                    <div style="grid-column:1/-1; text-align:center; color:var(--error); font-size:13px; font-weight: 500; padding:10px;">
                        ${data.message}
                    </div>
                `;
                document.getElementById('slots-header-label').textContent = 'Slots (Unavailable)';
                return;
            }

            document.getElementById('slots-header-label').textContent = `Slots on Shift: ${data.working_hours}`;

            if (data.slots.length === 0) {
                slotsGrid.innerHTML = `
                    <div style="grid-column:1/-1; text-align:center; color:var(--text-muted); font-size:13px; padding:10px;">
                        No active slots left on this date.
                    </div>
                `;
                return;
            }

            slotsGrid.innerHTML = data.slots.map(slot => {
                const disabledAttr = (slot.booked || slot.isPast) ? 'disabled' : '';
                return `
                    <button class="slot-btn" ${disabledAttr} onclick="selectBookingSlot('${slot.time}', this)">
                        ${slot.label.split(' - ')[0]}
                    </button>
                `;
            }).join('');
        } else {
            slotsGrid.innerHTML = `<div style="grid-column:1/-1; color:var(--error); text-align:center;">${data.message}</div>`;
        }
    } catch (e) {
        slotsGrid.innerHTML = `<div style="grid-column:1/-1; color:var(--error); text-align:center;">Server error.</div>`;
    }
}

function selectBookingSlot(slotTime, elem) {
    State.selectedBookingSlot = slotTime;
    document.querySelectorAll('.slot-btn').forEach(btn => btn.classList.remove('active'));
    elem.classList.add('active');
    document.getElementById('confirm-booking-btn').disabled = false;
}

async function handleConfirmBooking() {
    if (!State.selectedBookingDoctor || !State.selectedBookingDate || !State.selectedBookingSlot) {
        return;
    }

    const confirmBtn = document.getElementById('confirm-booking-btn');
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Processing...';

    try {
        console.info("[CareSync] booking appointment", {
            patientId: State.currentUser?.id,
            doctorId: State.selectedBookingDoctor.id,
            date: State.selectedBookingDate,
            slot: State.selectedBookingSlot
        });
        const res = await window.apiFetch('/api/appointments', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${State.token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                doctor_id: State.selectedBookingDoctor.id,
                appointment_date: State.selectedBookingDate,
                slot_time: State.selectedBookingSlot
            })
        });
        const data = await res.json();
        console.info("[CareSync] booking response", {
            ok: res.ok,
            status: res.status,
            appointment: data.appointment,
            message: data.message
        });

        if (res.ok) {
            closeBookingModal();
            showToast(
                "Appointment Confirmed!", 
                `Visit with ${State.selectedBookingDoctor.name} scheduled for ${State.selectedBookingDate} at ${formatAMPM(State.selectedBookingSlot)}.`, 
                "success"
            );
            
            if (State.activeTab === 'patient-appointments') {
                loadPatientAppointments();
            } else {
                switchTab('patient-appointments');
            }
        } else {
            showToast("Booking Rejected", data.message, "error");
        }
    } catch (e) {
        showToast("Error", "Could not record appointment.", "error");
    } finally {
        confirmBtn.textContent = 'Confirm Booking';
        confirmBtn.disabled = false;
    }
}

async function cancelAppointment(appId) {
    if (!confirm("Are you sure you want to cancel this appointment?")) return;

    try {
        const res = await window.apiFetch(`/api/appointments/${encodeURIComponent(appId)}`, {
            method: 'PATCH',
            headers: { 'Authorization': `Bearer ${State.token}` },
            body: JSON.stringify({ status: 'Cancelled' })
        });
        const data = await res.json();

        if (res.ok) {
            showToast("Appointment Cancelled", data.message, "warning");
            loadPatientAppointments();
        } else {
            showToast("Action Failed", data.message, "error");
        }
    } catch (e) {
        showToast("Error", "Communication error during cancellation.", "error");
    }
}

async function updateAppointmentStatus(appId, status) {
    try {
        const res = await window.apiFetch(`/api/appointments/${encodeURIComponent(appId)}`, {
            method: 'PATCH',
            headers: { 'Authorization': `Bearer ${State.token}` },
            body: JSON.stringify({ status: status })
        });
        const data = await res.json();

        if (res.ok) {
            showToast("Agenda Updated", `Slot status marked as ${status}.`, "success");
            
            loadDoctorSchedule();
        } else {
            showToast("Action Failed", data.message, "error");
        }
    } catch (e) {
        showToast("Error", "Failed to update slot status.", "error");
    }
}

function openAddDoctorModal() {
    State.editingDoctorId = null;
    document.getElementById('doctor-modal-title').textContent = 'Register New Doctor';
    document.getElementById('doctor-modal-submit').textContent = 'Register Staff';
    document.getElementById('add-doc-form').reset();
    document.getElementById('add-doc-password').required = true;
    document.getElementById('add-doctor-modal').classList.add('active');
    document.body.style.overflow = 'hidden';
}

function closeAddDoctorModal() {
    document.getElementById('add-doctor-modal').classList.remove('active');
    document.body.style.overflow = '';
    State.editingDoctorId = null;
}

async function openEditDoctorModal(docId) {
    const res = await window.apiFetch(`/api/doctors/${encodeURIComponent(docId)}`, {
        headers: { 'Authorization': `Bearer ${State.token}` }
    });
    const doc = await res.json();
    if (!res.ok) {
        showToast("Lookup Failed", doc.message, "error");
        return;
    }

    State.editingDoctorId = doc.id;
    document.getElementById('doctor-modal-title').textContent = 'Edit Doctor Account';
    document.getElementById('doctor-modal-submit').textContent = 'Save Changes';
    document.getElementById('add-doc-password').required = false;
    document.getElementById('add-doc-name').value = doc.name || '';
    document.getElementById('add-doc-email').value = doc.email || '';
    document.getElementById('add-doc-phone').value = doc.phone || '';
    document.getElementById('add-doc-license').value = doc.license_number || '';
    document.getElementById('add-doc-spec').value = doc.specialization || 'General Medicine';
    document.getElementById('add-doc-department').value = doc.department || '';
    document.getElementById('add-doc-exp').value = doc.experience || '';
    document.getElementById('add-doc-fee').value = doc.consultation_fee || '';
    document.getElementById('add-doc-qualification').value = doc.qualification || '';
    document.getElementById('add-doc-gender').value = doc.gender || 'Female';
    document.getElementById('add-doc-dob').value = doc.date_of_birth || '';
    document.getElementById('add-doc-status').value = doc.status || 'Active';
    document.getElementById('add-doc-avatar').value = doc.profile_picture || doc.avatar || '';
    document.getElementById('add-doc-address').value = doc.address || '';
    document.getElementById('add-doc-bio').value = doc.bio || '';
    document.getElementById('add-doc-password').value = '';
    document.getElementById('add-doctor-modal').classList.add('active');
    document.body.style.overflow = 'hidden';
}

async function handleConfirmAddDoctor(event) {
    event.preventDefault();
    const payload = {
        name: document.getElementById('add-doc-name').value,
        email: document.getElementById('add-doc-email').value,
        phone: document.getElementById('add-doc-phone').value,
        license_number: document.getElementById('add-doc-license').value,
        specialization: document.getElementById('add-doc-spec').value,
        department: document.getElementById('add-doc-department').value,
        experience: document.getElementById('add-doc-exp').value,
        consultation_fee: document.getElementById('add-doc-fee').value,
        qualification: document.getElementById('add-doc-qualification').value,
        gender: document.getElementById('add-doc-gender').value,
        date_of_birth: document.getElementById('add-doc-dob').value,
        status: document.getElementById('add-doc-status').value,
        profile_picture: document.getElementById('add-doc-avatar').value,
        avatar: document.getElementById('add-doc-avatar').value,
        address: document.getElementById('add-doc-address').value,
        bio: document.getElementById('add-doc-bio').value,
        password: document.getElementById('add-doc-password').value
    };
    if (!payload.password && State.editingDoctorId) {
        delete payload.password;
    }

    try {
        const url = State.editingDoctorId ? `/api/doctors/${encodeURIComponent(State.editingDoctorId)}` : '/api/doctors';
        const res = await window.apiFetch(url, {
            method: State.editingDoctorId ? 'PUT' : 'POST',
            headers: { 'Authorization': `Bearer ${State.token}` },
            body: JSON.stringify(payload)
        });
        const data = await res.json();

        if (res.ok) {
            closeAddDoctorModal();
            showToast("Doctor Saved", data.message, "success");
            loadAdminDoctorsTable();
        } else {
            showToast("Registration Failed", data.message, "error");
        }
    } catch (e) {
        showToast("Error", "Failed to add doctor.", "error");
    }
}

async function removeDoctor(docId) {
    if (!confirm("Warning: Removing this doctor will cancel all of their active appointments. Continue?")) return;

    try {
        const res = await window.apiFetch(`/api/doctors/${encodeURIComponent(docId)}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${State.token}` }
        });
        const data = await res.json();

        if (res.ok) {
            showToast("Doctor Removed", data.message, "warning");
            loadAdminDoctorsTable();
        } else {
            showToast("Action Failed", data.message, "error");
        }
    } catch (e) {
        showToast("Error", "Registry update failed.", "error");
    }
}

function openAdminModal() {
    State.editingAdminId = null;
    document.getElementById('admin-modal-title').textContent = 'Create Admin';
    document.getElementById('admin-modal-submit').textContent = 'Create Admin';
    document.getElementById('admin-account-form').reset();
    document.getElementById('admin-account-password').required = true;
    document.getElementById('admin-account-modal').classList.add('active');
    document.body.style.overflow = 'hidden';
}

function closeAdminModal() {
    State.editingAdminId = null;
    document.getElementById('admin-account-modal').classList.remove('active');
    document.body.style.overflow = '';
}

async function openEditAdminModal(adminId) {
    const res = await window.apiFetch(`/api/admins/${encodeURIComponent(adminId)}`, {
        headers: { 'Authorization': `Bearer ${State.token}` }
    });
    const admin = await res.json();
    if (!res.ok) {
        showToast("Lookup Failed", admin.message, "error");
        return;
    }

    State.editingAdminId = admin.id;
    document.getElementById('admin-modal-title').textContent = 'Edit Admin';
    document.getElementById('admin-modal-submit').textContent = 'Save Admin';
    document.getElementById('admin-account-password').required = false;
    document.getElementById('admin-account-name').value = admin.name || '';
    document.getElementById('admin-account-email').value = admin.email || '';
    document.getElementById('admin-account-phone').value = admin.phone || '';
    document.getElementById('admin-account-role').value = admin.admin_role || 'Hospital Admin';
    document.getElementById('admin-account-status').value = admin.status || 'Active';
    document.getElementById('admin-account-picture').value = admin.profile_picture || admin.avatar || '';
    document.getElementById('admin-account-password').value = '';
    document.getElementById('admin-account-modal').classList.add('active');
    document.body.style.overflow = 'hidden';
}

async function handleConfirmAdmin(event) {
    event.preventDefault();
    const payload = {
        name: document.getElementById('admin-account-name').value,
        email: document.getElementById('admin-account-email').value,
        phone: document.getElementById('admin-account-phone').value,
        admin_role: document.getElementById('admin-account-role').value,
        status: document.getElementById('admin-account-status').value,
        profile_picture: document.getElementById('admin-account-picture').value,
        password: document.getElementById('admin-account-password').value
    };
    if (!payload.password && State.editingAdminId) {
        delete payload.password;
    }

    try {
        const url = State.editingAdminId ? `/api/admins/${encodeURIComponent(State.editingAdminId)}` : '/api/admins';
        const res = await window.apiFetch(url, {
            method: State.editingAdminId ? 'PUT' : 'POST',
            headers: { 'Authorization': `Bearer ${State.token}` },
            body: JSON.stringify(payload)
        });
        const data = await res.json();

        if (res.ok) {
            closeAdminModal();
            showToast("Admin Saved", data.message, "success");
            loadAdminUsersTable();
        } else {
            showToast("Admin Save Failed", data.message, "error");
        }
    } catch (e) {
        showToast("Error", "Admin account update failed.", "error");
    }
}

async function removeAdmin(adminId) {
    if (!confirm("Delete this admin account?")) return;

    try {
        const res = await window.apiFetch(`/api/admins/${encodeURIComponent(adminId)}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${State.token}` }
        });
        const data = await res.json();

        if (res.ok) {
            showToast("Admin Deleted", data.message, "warning");
            loadAdminUsersTable();
        } else {
            showToast("Action Failed", data.message, "error");
        }
    } catch (e) {
        showToast("Error", "Admin delete failed.", "error");
    }
}

// 9. Toast Notification System
function showToast(title, message, type = 'info') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    let iconSvg = '';
    if (type === 'success') {
        iconSvg = `<svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>`;
    } else if (type === 'error') {
        iconSvg = `<svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="15" x2="9" y1="9" y2="15"/><line x1="9" x2="15" y1="9" y2="15"/></svg>`;
    } else if (type === 'warning') {
        iconSvg = `<svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" x2="12" y1="9" y2="13"/><line x1="12" x2="12.01" y1="17" y2="17"/></svg>`;
    } else {
        iconSvg = `<svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`;
    }

    toast.innerHTML = `
        <div class="toast-icon-wrapper">${iconSvg}</div>
        <div class="toast-content">
            <h4 class="toast-title">${title}</h4>
            <p class="toast-message">${message}</p>
        </div>
        <button class="toast-close-btn" onclick="this.parentElement.remove()" aria-label="Close">×</button>
    `;

    container.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(10px)';
        setTimeout(() => toast.remove(), 300);
    }, 6000);
}

// 10. Theme Management
function toggleTheme() {
    const activeTheme = document.documentElement.getAttribute('data-theme');
    const newTheme = activeTheme === 'dark' ? 'light' : 'dark';
    
    document.documentElement.setAttribute('data-theme', newTheme);
    localStorage.setItem('hms_theme', newTheme);
    updateThemeIcon(newTheme);
    
    showToast("Theme Updated", `Switched layout colors to ${newTheme} mode.`, "success");
}

function updateThemeIcon(theme) {
    const sunIcon = document.getElementById('theme-icon-sun');
    const moonIcon = document.getElementById('theme-icon-moon');
    
    if (theme === 'dark') {
        sunIcon.style.display = 'block';
        moonIcon.style.display = 'none';
    } else {
        sunIcon.style.display = 'none';
        moonIcon.style.display = 'block';
    }
}

function formatAMPM(time24) {
    const [h, m] = time24.split(':');
    let hours = parseInt(h, 10);
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    hours = hours ? hours : 12;
    return `${hours}:${m} ${ampm}`;
}

function timeToMinutes(timeStr) {
    const [hours, minutes] = timeStr.split(':').map(Number);
    return hours * 60 + minutes;
}

function sameId(left, right) {
    return String(left) === String(right);
}

function formatDateInputValue(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function parseDateForDisplay(dateString) {
    if (!dateString || !/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
        return new Date(dateString);
    }

    const [year, month, day] = dateString.split('-').map(Number);
    return new Date(year, month - 1, day);
}

// ── Modal UX: Escape to close & click-overlay to close ──────────────────────
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (document.getElementById('booking-modal')?.classList.contains('active'))      closeBookingModal();
    if (document.getElementById('add-doctor-modal')?.classList.contains('active'))   closeAddDoctorModal();
    if (document.getElementById('admin-account-modal')?.classList.contains('active')) closeAdminModal();
});

['booking-modal', 'add-doctor-modal', 'admin-account-modal'].forEach(id => {
    document.getElementById(id)?.addEventListener('click', (e) => {
        if (e.target.id === id) {
            if (id === 'booking-modal')       closeBookingModal();
            if (id === 'add-doctor-modal')    closeAddDoctorModal();
            if (id === 'admin-account-modal') closeAdminModal();
        }
    });
});

// Explicit bindings to the global window context for inline HTML events compatibility
window.switchAuthRole = switchAuthRole;
window.toggleAuthForm = toggleAuthForm;
window.handleLogin = handleLogin;
window.handleRegister = handleRegister;
window.handleLogout = handleLogout;
window.switchTab = switchTab;
window.filterDoctors = filterDoctors;
window.setSpecialtyFilter = setSpecialtyFilter;
window.openBookingModal = openBookingModal;
window.closeBookingModal = closeBookingModal;
window.selectBookingDate = selectBookingDate;
window.selectBookingSlot = selectBookingSlot;
window.handleConfirmBooking = handleConfirmBooking;
window.cancelAppointment = cancelAppointment;
window.updateAppointmentStatus = updateAppointmentStatus;
window.handleSaveAvailability = handleSaveAvailability;
window.openAddDoctorModal = openAddDoctorModal;
window.closeAddDoctorModal = closeAddDoctorModal;
window.openEditDoctorModal = openEditDoctorModal;
window.handleConfirmAddDoctor = handleConfirmAddDoctor;
window.removeDoctor = removeDoctor;
window.openAdminModal = openAdminModal;
window.closeAdminModal = closeAdminModal;
window.openEditAdminModal = openEditAdminModal;
window.handleConfirmAdmin = handleConfirmAdmin;
window.removeAdmin = removeAdmin;
window.resetDatabaseState = resetDatabaseState;
window.viewDBTable = viewDBTable;
window.toggleTheme = toggleTheme;
window.showHomePage = showHomePage;

// Initialize the landing page interactions
initHomePage();
