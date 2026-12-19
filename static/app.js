// Job Search UI. Plain JS, no build step.

const state = {
    status: '',          // '' = all statuses
    searchId: null,      // filter jobs to one saved search
    companyId: null,     // ...or to one company (only one of the two at a time)
    selectedCompanies: new Set(),  // ticked in the company list, for "Check selected"
    companyKind: '',     // company list filter: '' (all), 'jsearch' or 'career' (KAN-33)
    statuses: [],
    searches: [],
    companies: [],
    atsLabels: {},
    openJobId: null,
};

const STATUS_LABELS = {
    new: 'New',
    interested: 'Interested',
    applied: 'Applied',
    interviewing: 'Interviewing',
    offer: 'Offer',
    accepted: 'Accepted',
    offer_declined: 'Offer Declined',
    rejected: 'Rejected',
    not_a_fit: 'Not a fit',
};

// Escape text for safe insertion into HTML.
function esc(text) {
    if (text === null || text === undefined) return '';
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

// Only allow http(s) URLs into href attributes.
function safeUrl(url) {
    if (!url) return '';
    const s = String(url).trim();
    if (/^https?:\/\//i.test(s)) return esc(s);
    return '';
}

async function api(path, options = {}) {
    const opts = { ...options };
    if (opts.body && typeof opts.body !== 'string') {
        opts.body = JSON.stringify(opts.body);
        opts.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    }
    const response = await fetch(path, opts);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const err = new Error(data.error || `Request failed (${response.status})`);
        err.status = response.status;
        err.data = data;  // e.g. which job a duplicate matches
        throw err;
    }
    return data;
}

// action: an optional {label, run} button after the text (Undo); clicking it runs once and hides the message.
function showMessage(text, isError = false, action = null) {
    const el = document.getElementById('message');
    el.textContent = text;
    if (action) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'small secondary message-action';
        button.textContent = action.label;
        button.onclick = () => { el.classList.add('hidden'); action.run(); };
        el.append(' ', button);
    }
    el.classList.toggle('error', isError);
    el.classList.remove('hidden');
    clearTimeout(showMessage.timer);
    showMessage.timer = setTimeout(() => el.classList.add('hidden'), isError ? 10000 : 6000);
}

function relativeDate(iso) {
    if (!iso) return '';
    const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
    if (days <= 0) return 'today';
    if (days === 1) return '1 day ago';
    if (days < 30) return `${days} days ago`;
    return new Date(iso).toLocaleDateString();
}

// Pay from the parsed numbers when there are any; otherwise the site's own wording.
function salaryText(job) {
    if (!job.salary_min && !job.salary_max) return job.salary_text || '';
    const hourly = job.salary_period === 'HOUR';
    const fmt = n => hourly || n < 1000 ? `$${n.toFixed(2)}` : `$${(n / 1000).toFixed(n % 1000 ? 1 : 0)}k`;
    const range = job.salary_min && job.salary_max && job.salary_min !== job.salary_max
        ? `${fmt(job.salary_min)}–${fmt(job.salary_max)}`
        : fmt(job.salary_min || job.salary_max);
    const period = { YEAR: '/yr', HOUR: '/hr', MONTH: '/mo' }[job.salary_period] || '';
    return range + period;
}

const WORK_MODE_LABELS = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-site' };

function shortDate(iso) {
    if (!iso) return '';
    // Plain dates ("2026-11-20", or midnight UTC as sites send posting dates) are calendar days,
    // so show that day rather than converting to local time (which would show the day before).
    const dateOnly = /^\d{4}-\d{2}-\d{2}(T00:00(:00(\.0+)?)?(Z|[+-]00:?00)?)?$/.test(iso);
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric',
                                                         ...(dateOnly ? { timeZone: 'UTC' } : {}) });
}

// Calendar days from today to the closing date (0 = closes today, negative = already closed), or null.
// Plain dates count as that day, not converted to local time (see shortDate).
function closingDays(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return null;
    const dateOnly = /^\d{4}-\d{2}-\d{2}(T00:00(:00(\.0+)?)?(Z|[+-]00:?00)?)?$/.test(iso);
    const d = new Date(iso);
    if (isNaN(d)) return null;
    const close = dateOnly ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
                           : Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    const now = new Date();
    return Math.round((close - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
}

// "2026-12-05" for a closing date (the same calendar day closingDays counts to).
function closingDayIso(iso) {
    const days = closingDays(iso);
    if (days === null) return '';
    const now = new Date();
    return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) + days * 86400000).toISOString().slice(0, 10);
}

// Pink card (KAN-41): a New or Interested job closing today through 3 days from now.
function closingSoon(job) {
    const days = closingDays(job.closes_at);
    return ['new', 'interested'].includes(job.status) && days !== null && days >= 0 && days <= 3;
}

const INTEREST_LABELS = { high: 'High', medium: 'Medium', low: 'Low' };

// Today as "2026-12-19" (her calendar day, not UTC).
function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// The status menu in a job's details; when the change is cancelled the menu goes back.
async function changeStatus(jobId, select, current) {
    if (!await setStatus(jobId, select.value, current)) select.value = current;
}

// Every status change goes through here. Not a fit asks why (KAN-40/45). Leaving the statuses that show
// Job Application Details for New or Interested asks whether to keep them (KAN-48), and marking a job
// Applied then asks for them. Interviewing, Offer and Rejected fill in Response to Resume (KAN-59), Offer
// fills in Offer Extended (KAN-60): the server does that when they're empty; here she's asked before a date
// already there is replaced. Interviewing then asks for the Interview 1 date, Offer for the offer's details.
// Resolves to false when she cancels.
async function setStatus(jobId, status, current) {
    if (status === current) return true;
    if (status === 'not_a_fit') return markNotFit(jobId);
    const body = { status };
    const job = await api(`/api/jobs/${jobId}`);
    if (['new', 'interested'].includes(status) && !['new', 'interested'].includes(current)) {
        if (hasApplicationDetails(job)) {
            const keep = await askKeepApplicationDetails(job, status);
            if (keep === null) return false;
            if (!keep) APPLICATION_FIELDS.forEach(f => { body[f] = null; });
        }
    }
    // Offer fills Response to Resume only when empty (her answer to KAN-59 #4), without asking.
    if (['interviewing', 'rejected'].includes(status) && job.response_date
            && await askReplaceDate('Response to Resume', job.response_date)) {
        body.response_date = todayIso();
    }
    if (status === 'offer' && job.offer_extended && await askReplaceDate('Offer Extended', job.offer_extended)) {
        body.offer_extended = todayIso();
    }
    if (!await updateJob(jobId, body)) return false;
    if (status === 'applied') {
        const values = await askApplicationDetails(await api(`/api/jobs/${jobId}`));
        if (values) await saveApplicationValues(jobId, values, 'Application details saved.');
    } else if (status === 'interviewing') {
        const day = await askInterviewDate(await api(`/api/jobs/${jobId}`));
        if (day) await saveApplicationValues(jobId, { interview1_at: day }, 'Interview 1 date saved.');
    } else if (status === 'offer') {
        const values = await askOfferDetails(await api(`/api/jobs/${jobId}`));
        if (values) await saveApplicationValues(jobId, values, 'Offer details saved.');
    }
    return true;
}

// "Response to Resume has a date of Dec 2, 2026. Do you want to replace this date with a new date?"
// Yes (resolves true) puts today's date in its place; No keeps it (KAN-59, KAN-60).
function askReplaceDate(label, iso) {
    const modal = modalBox('replaceDateModal');
    return new Promise(resolve => {
        const onKey = e => { if (e.key === 'Escape') done(false); };
        const done = value => { modal.classList.add('hidden'); document.removeEventListener('keydown', onKey); resolve(value); };
        document.addEventListener('keydown', onKey);
        modal.onclick = e => { if (e.target === modal) done(false); };
        modal.innerHTML = `<div class="rank-modal-box link-box" role="dialog" aria-label="Replace the ${esc(label)} date?">
            <div class="rank-modal-head"><h3>Replace the date?</h3></div>
            <p>${esc(label)} has a date of ${esc(shortDate(iso))}. Do you want to replace this date with a new date?</p>
            <div class="hint"><b>Yes</b> puts today's date (${esc(shortDate(todayIso()))}) in its place. <b>No</b> keeps ${esc(shortDate(iso))}.</div>
            <div class="link-buttons">
                <button type="button" class="small replace-yes">Yes</button>
                <button type="button" class="small secondary replace-no">No</button>
            </div>
        </div>`;
        modal.querySelector('.replace-yes').onclick = () => done(true);
        modal.querySelector('.replace-no').onclick = () => done(false);
        modal.classList.remove('hidden');
        modal.querySelector('.replace-no').focus();
    });
}

// After marking a job Interviewing: the Interview 1 date (KAN-59). Starts empty (or the date already saved);
// Skip leaves it for later. The "Interview 2 scheduled" links on an open job ask the same way for Interviews 2-4
// (KAN-58). Resolves to the date, or null.
function askInterviewDate(job, n = 1) {
    const modal = modalBox('interviewModal');
    const key = `interview${n}_at`;
    return new Promise(resolve => {
        const onKey = e => { if (e.key === 'Escape') done(null); };
        const done = value => { modal.classList.add('hidden'); document.removeEventListener('keydown', onKey); resolve(value); };
        document.addEventListener('keydown', onKey);
        modal.onclick = e => { if (e.target === modal) done(null); };
        modal.innerHTML = `<div class="rank-modal-box link-box" role="dialog" aria-label="Interview ${n}">
            <div class="rank-modal-head"><h3>Interview ${n}</h3></div>
            <div class="rank-modal-job">${esc(job.title || '')}${job.company ? ' · ' + esc(job.company) : ''}</div>
            <div class="hint">${n === 1 ? `Marked Interviewing. When is the first interview? You can skip this and add it later
                with the Edit button by the job's dates.` : `When is interview ${n}?`}</div>
            <label>Interview ${n} <input type="date" id="interviewDay" value="${esc((job[key] || '').slice(0, 10))}"></label>
            <div class="link-buttons">
                <button type="button" class="small interview-save">Save</button>
                <button type="button" class="small secondary interview-skip">${n === 1 ? 'Skip' : 'Cancel'}</button>
            </div>
        </div>`;
        const input = modal.querySelector('#interviewDay');
        modal.querySelector('.interview-save').onclick = () => done(input.value || null);
        modal.querySelector('.interview-skip').onclick = () => done(null);
        modal.classList.remove('hidden');
        input.focus();
    });
}

// After marking a job Offer: Offer Status and Offer Notes, both optional (KAN-60). Declined moves the job to
// Offer Declined and Accepted to Accepted when saved (the server does that). Resolves to the values, or null.
function askOfferDetails(job) {
    const modal = modalBox('offerModal');
    return new Promise(resolve => {
        const onKey = e => { if (e.key === 'Escape') done(null); };
        const done = value => { modal.classList.add('hidden'); document.removeEventListener('keydown', onKey); resolve(value); };
        document.addEventListener('keydown', onKey);
        modal.onclick = e => { if (e.target === modal) done(null); };
        modal.innerHTML = `<div class="rank-modal-box applied-box" role="dialog" aria-label="Offer details">
            <div class="rank-modal-head"><h3>Offer details</h3></div>
            <div class="rank-modal-job">${esc(job.title || '')}${job.company ? ' · ' + esc(job.company) : ''}</div>
            <div class="hint">Marked Offer${job.offer_extended ? `; Offer Extended ${esc(shortDate(job.offer_extended))}` : ''}.
                Both are optional and can be changed later under Offer Details.</div>
            <div class="edit-grid">
                <label>Offer Status ${offerStatusSelect('offerStatusPick', job.offer_status)}</label>
                <label class="wide">Offer Notes <textarea id="offerNotesPick" rows="3">${esc(job.offer_notes || '')}</textarea></label>
            </div>
            <div class="link-buttons">
                <button type="button" class="small offer-save">Save</button>
                <button type="button" class="small secondary offer-skip">Skip</button>
            </div>
        </div>`;
        modal.querySelector('.offer-save').onclick = () => done({
            offer_status: modal.querySelector('#offerStatusPick').value,
            offer_notes: modal.querySelector('#offerNotesPick').value });
        modal.querySelector('.offer-skip').onclick = () => done(null);
        modal.classList.remove('hidden');
        modal.querySelector('select').focus();
    });
}

const OFFER_STATUS_LABELS = { accepted: 'Accepted', declined: 'Declined' };

function offerStatusSelect(id, value) {
    return `<select id="${id}"><option value=""></option>${Object.entries(OFFER_STATUS_LABELS).map(([k, l]) =>
        `<option value="${k}" ${k === value ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
}

// --- why a job is Not a fit (KAN-40, notes KAN-45) ------------------------------------------------
// Marking a job Not a fit asks for a reason (required) and optional notes; Cancel leaves the status as it was.
// Jobs marked before this have none: their "No reason" tag adds one, and any reason tag changes it.

const NOT_FIT_NOTES_MAX = 500;  // same as the server

// A job's reasons as a list of keys, in the list's order (stored as "location,qualifications"; KAN-50).
function notFitKeys(job) {
    const keys = String(job.not_fit_reason || '').split(',').map(k => k.trim());
    return state.notFitReasonOrder.filter(k => keys.includes(k));
}

function notFitLabels(job) {
    return notFitKeys(job).map(k => state.notFitReasons[k]).join(', ');
}

async function markNotFit(jobId) {
    const answer = await askNotFitReason(jobId, [], '');
    if (!answer) return false;
    return updateJob(jobId, { status: 'not_a_fit', not_fit_reason: answer.reasons, not_fit_notes: answer.notes });
}

async function changeNotFitReason(event, jobId) {
    event.stopPropagation();
    const job = (state.listedJobs || []).find(j => j.id === jobId) || {};
    const current = notFitKeys(job);
    const answer = await askNotFitReason(jobId, current, job.not_fit_notes || '');
    if (answer && (answer.reasons.join(',') !== current.join(',') || answer.notes !== (job.not_fit_notes || ''))) {
        await updateJob(jobId, { not_fit_reason: answer.reasons, not_fit_notes: answer.notes });
    }
}

// Resolves to {reasons: [keys], notes} once at least one reason is picked and Save is clicked, or null on Cancel.
// Each reason button turns on and off, so several can be picked (KAN-50); there's one notes box for all of them.
function askNotFitReason(jobId, current, notes) {
    const job = (state.listedJobs || []).find(j => j.id === jobId) || {};
    const modal = modalBox('notFitModal');
    return new Promise(resolve => {
        const picked = new Set(current.filter(k => state.notFitReasons[k]));
        const onKey = e => { if (e.key === 'Escape') done(null); };
        const done = value => { modal.classList.add('hidden'); document.removeEventListener('keydown', onKey); resolve(value); };
        document.addEventListener('keydown', onKey);
        modal.onclick = e => { if (e.target === modal) done(null); };
        modal.innerHTML = `<div class="rank-modal-box not-fit-box" role="dialog" aria-label="Why is this job not a fit?">
            <div class="rank-modal-head"><h3>Why is this job not a fit?</h3></div>
            <div class="rank-modal-job">${esc(job.title || '')}${job.company ? ' · ' + esc(job.company) : ''}</div>
            <div class="hint">Pick one or more.</div>
            <div class="not-fit-options">
                ${state.notFitReasonOrder.map(key => `<button type="button" class="not-fit-option"
                    data-reason="${esc(key)}"><span class="tick" aria-hidden="true"></span>${esc(state.notFitReasons[key])}</button>`).join('')}
            </div>
            <label>Not a fit Notes <span class="hint-inline">(optional)</span>
                <textarea id="notFitNotes" rows="3" maxlength="${NOT_FIT_NOTES_MAX}">${esc(notes || '')}</textarea>
            </label>
            <div class="char-count" id="notFitCount"></div>
            <div class="link-buttons">
                <button type="button" class="small not-fit-save">Save</button>
                <button type="button" class="small secondary not-fit-cancel">Cancel</button>
            </div>
        </div>`;
        const save = modal.querySelector('.not-fit-save');
        const text = modal.querySelector('#notFitNotes');
        const count = () => { modal.querySelector('#notFitCount').textContent = `${text.value.length} / ${NOT_FIT_NOTES_MAX}`; };
        const refresh = () => {
            save.disabled = !picked.size;
            save.title = picked.size ? '' : 'Pick at least one reason first';
            modal.querySelectorAll('.not-fit-option').forEach(b => {
                const on = picked.has(b.dataset.reason);
                b.classList.toggle('on', on);
                b.setAttribute('aria-pressed', on);
                b.querySelector('.tick').textContent = on ? '✓' : '';
            });
        };
        modal.querySelectorAll('.not-fit-option').forEach(b => {
            b.onclick = () => { picked.has(b.dataset.reason) ? picked.delete(b.dataset.reason) : picked.add(b.dataset.reason); refresh(); };
        });
        text.oninput = count;
        save.onclick = () => {
            if (picked.size) done({ reasons: state.notFitReasonOrder.filter(k => picked.has(k)), notes: text.value.trim() });
        };
        modal.querySelector('.not-fit-cancel').onclick = () => done(null);
        refresh();
        count();
        modal.classList.remove('hidden');
        (modal.querySelector('.not-fit-option.on') || modal.querySelector('.not-fit-option')).focus();
    });
}

function notFitTag(job) {
    const label = notFitLabels(job);
    const tip = label ? (job.not_fit_notes ? `Notes: ${job.not_fit_notes}\n\nClick to change the reasons or notes`
                                           : 'Click to change the reasons or add notes')
                      : 'Add why this job is not a fit';
    return `<button type="button" class="badge not-fit-reason ${label ? '' : 'missing'}" title="${esc(tip)}"
        onclick="changeNotFitReason(event, ${job.id})">${label ? 'Why: ' + esc(label) : 'No reason – add one'}${
        label && job.not_fit_notes ? ' <span class="has-notes" aria-label="has notes">✎</span>' : ''}</button> `;
}

// The Not a fit reasons as plain text, for a closed card (KAN-65); hover for the notes.
function notFitText(job) {
    const label = notFitLabels(job);
    return `<span class="badge not-fit-reason ${label ? '' : 'missing'}"${job.not_fit_notes ? ` title="${esc('Notes: ' + job.not_fit_notes)}"` : ''}>${
        label ? 'Why: ' + esc(label) : 'No reason given'}${label && job.not_fit_notes ? ' <span class="has-notes" aria-label="has notes">✎</span>' : ''}</span> `;
}

// A popup reused by the windows below (created once, hidden between uses).
function modalBox(id) {
    let modal = document.getElementById(id);
    if (!modal) {
        modal = document.createElement('div');
        modal.id = id;
        modal.className = 'rank-modal hidden';
        document.body.appendChild(modal);
    }
    return modal;
}

// --- Job Application Details (KAN-48) ---------------------------------------------------------------
// Marking a job Applied asks for them (all optional; Skip saves nothing more). On an open job they're under
// the Application Details toggle (KAN-58), which shows once Resume Submitted has a date.

const INTERVIEW_FIELDS = [1, 2, 3, 4].flatMap(n => [`interview${n}_at`, `interview${n}_notes`]);
const OFFER_FIELDS = ['offer_extended', 'offer_status', 'offer_notes'];
const APPLICATION_FIELDS = ['resume_submitted', 'response_date', 'cover_letter', 'resume_link',
                            'listing_copy_location', 'callback_chances', 'application_notes',
                            ...INTERVIEW_FIELDS, ...OFFER_FIELDS];
const APPLICATION_CHECKS = ['cover_letter'];

function hasApplicationDetails(job) {
    return APPLICATION_FIELDS.some(f => job[f] !== null && job[f] !== undefined && job[f] !== '');
}

// The inputs, for the Applied window (prefix "a") and the Application Details Edit (prefix "e").
// Each input names its field (data-field), which is what a box's Save Details reads.
function applicationInputsHtml(job, prefix) {
    const id = job.id, v = k => esc(job[k] || ''), day = iso => esc((iso || '').slice(0, 10));
    const f = name => `id="${prefix}-${name}-${id}" data-field="${name}"`;
    const link = safeUrl(job.resume_link);
    return `<div class="edit-grid">
        <label>Resume Submitted <input type="date" ${f('resume_submitted')} value="${day(job.resume_submitted)}"></label>
        <label>Response to Resume <input type="date" ${f('response_date')} value="${day(job.response_date)}"></label>
        <div class="checks">
            <label class="check"><input type="checkbox" ${f('cover_letter')} ${job.cover_letter ? 'checked' : ''}> Cover letter included</label>
        </div>
        <label class="wide">Resume Update page
            <span class="link-row"><input ${f('resume_link')} value="${v('resume_link')}" placeholder="https://…">
            ${link ? `<a href="${link}" target="_blank" rel="noopener noreferrer">Open ↗</a>` : ''}</span></label>
        <label class="wide">Job listing copy location <input ${f('listing_copy_location')} maxlength="200" value="${v('listing_copy_location')}"></label>
        <label class="wide">Chances of a call back &amp; why <textarea ${f('callback_chances')} maxlength="500" rows="3">${v('callback_chances')}</textarea></label>
        <label class="wide">Application Notes <textarea ${f('application_notes')} rows="3">${v('application_notes')}</textarea></label>
    </div>`;
}

function readApplicationInputs(jobId, prefix) {
    const values = {};
    APPLICATION_FIELDS.forEach(n => {
        const el = document.getElementById(`${prefix}-${n}-${jobId}`);
        if (el) values[n] = APPLICATION_CHECKS.includes(n) ? el.checked : el.value;  // only the boxes shown
    });
    return values;
}

async function saveApplicationValues(jobId, values, message) {
    try {
        await api(`/api/jobs/${jobId}`, { method: 'PATCH', body: values });
        if ('offer_status' in values) await loadMeta();   // Offer Status can move the job (KAN-60): status counts
        await loadJobs();
        if (document.getElementById(`detail-${jobId}`) && state.openJobId === jobId) await openJob(jobId, false);
        showMessage(message);
        return true;
    } catch (e) {
        showMessage(e.message, true);
        return false;
    }
}

// The window after marking a job Applied. Resolves to the values when she saves, or null for Skip.
function askApplicationDetails(job) {
    const modal = modalBox('appliedModal');
    return new Promise(resolve => {
        const onKey = e => { if (e.key === 'Escape') done(null); };
        const done = value => { modal.classList.add('hidden'); document.removeEventListener('keydown', onKey); resolve(value); };
        document.addEventListener('keydown', onKey);
        modal.onclick = e => { if (e.target === modal) done(null); };
        modal.innerHTML = `<div class="rank-modal-box applied-box" role="dialog" aria-label="Job Application Details">
            <div class="rank-modal-head"><h3>Job Application Details</h3></div>
            <div class="rank-modal-job">${esc(job.title || '')}${job.company ? ' · ' + esc(job.company) : ''}</div>
            <div class="hint">Marked Applied. Fill in what you have now; everything is optional and can be changed later
                under Application Details.</div>
            ${applicationInputsHtml(job, 'a')}
            <div class="link-buttons">
                <button type="button" class="small applied-save">Save</button>
                <button type="button" class="small secondary applied-skip">Skip</button>
            </div>
        </div>`;
        modal.querySelector('.applied-save').onclick = () => done(readApplicationInputs(job.id, 'a'));
        modal.querySelector('.applied-skip').onclick = () => done(null);
        modal.classList.remove('hidden');
        modal.querySelector('input').focus();
    });
}

// Leaving Applied (or later) for New / Interested: keep the details (hidden until it's Applied again)?
// Resolves to true (keep), false (clear) or null (cancel the status change).
function askKeepApplicationDetails(job, status) {
    const modal = modalBox('keepAppModal');
    return new Promise(resolve => {
        const onKey = e => { if (e.key === 'Escape') done(null); };
        const done = value => { modal.classList.add('hidden'); document.removeEventListener('keydown', onKey); resolve(value); };
        document.addEventListener('keydown', onKey);
        modal.onclick = e => { if (e.target === modal) done(null); };
        modal.innerHTML = `<div class="rank-modal-box link-box" role="dialog" aria-label="Keep the application details?">
            <div class="rank-modal-head"><h3>Keep the application details?</h3></div>
            <div class="rank-modal-job">${esc(job.title || '')}${job.company ? ' · ' + esc(job.company) : ''}</div>
            <div class="hint">Moving this job to ${esc(STATUS_LABELS[status] || status)}. <b>Yes</b> keeps its Job Application
                Details, hidden until you mark it Applied again. <b>No</b> clears them.</div>
            <div class="link-buttons">
                <button type="button" class="small keep-yes">Yes</button>
                <button type="button" class="small keep-no">No</button>
                <button type="button" class="small secondary keep-cancel">Cancel</button>
            </div>
        </div>`;
        modal.querySelector('.keep-yes').onclick = () => done(true);
        modal.querySelector('.keep-no').onclick = () => done(false);
        modal.querySelector('.keep-cancel').onclick = () => done(null);
        modal.classList.remove('hidden');
        modal.querySelector('.keep-yes').focus();
    });
}

function detailsList(items, empty) {
    if (!items.length) return `<div class="details-view empty-details">${esc(empty)}</div>`;
    return `<dl class="details-view">${items.map(([label, value, cls]) =>
        `<div class="${cls || ''}"><dt>${esc(label)}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
}

// Above the list on the Not a fit tab: how many jobs for each reason.
function renderNotFitCounts(jobs) {
    const box = document.getElementById('notFitCounts');
    if (!box) return;
    const fits = jobs.filter(j => j.status === 'not_a_fit');
    if (state.status !== 'not_a_fit' || !fits.length) { box.classList.add('hidden'); return; }
    const counts = {};
    // A job with several reasons counts under each of them (KAN-50).
    fits.forEach(j => { const keys = notFitKeys(j); (keys.length ? keys : ['']).forEach(k => { counts[k] = (counts[k] || 0) + 1; }); });
    const parts = state.notFitReasonOrder.filter(k => counts[k]).map(k => `${esc(state.notFitReasons[k])} <b>${counts[k]}</b>`);
    if (counts['']) parts.push(`No reason <b>${counts['']}</b>`);
    box.innerHTML = `<span class="reason-counts-label">Why not a fit:</span> ${parts.join(' · ')}`;
    box.classList.remove('hidden');
}

// --- meta / usage ------------------------------------------------------------

async function loadMeta() {
    const meta = await api('/api/meta');
    state.statuses = meta.statuses;
    state.notFitReasons = Object.fromEntries(meta.not_fit_reasons);
    state.notFitReasonOrder = meta.not_fit_reasons.map(([key]) => key);
    state.atsLabels = meta.ats_labels;
    state.atsHints = meta.ats_token_hints;
    state.priorities = meta.priorities;
    state.companyDefaults = meta.company_defaults;
    state.defaultKeywords = meta.default_keywords;
    const dk = document.getElementById('defaultKeywords');
    if (document.activeElement !== dk) dk.value = meta.default_keywords || '';
    state.area = meta.area;
    const home = document.getElementById('areaHome'), radius = document.getElementById('areaRadius');
    if (document.activeElement !== home) home.value = meta.area.home;
    if (document.activeElement !== radius) radius.value = meta.area.radius_miles;
    state.benefitScales = meta.benefit_scales;
    state.benefitTopicOrder = meta.benefit_topics.map(([key]) => key);
    state.benefitTopics = Object.fromEntries(meta.benefit_topics);
    state.aiName = meta.ai_name || 'ChatGPT';
    state.hasBenefitsAI = meta.has_benefits_ai;
    state.benefitsAI = meta.benefits_ai_name || 'ChatGPT';
    state.benefitsAIKey = meta.benefits_ai_key || 'OPENAI_API_KEY';
    state.matchingAI = meta.matching_ai_name || 'ChatGPT';
    const privacy = document.getElementById('pPrivacyHint');
    if (privacy) privacy.textContent = `Rank Jobs sends the resume (without phone or email), interests and each listing to ${state.matchingAI}.`;
    state.aiLookups = meta.ai_lookups_this_month;
    renderStatusTabs(meta.status_counts);
    renderUsage(meta.pages_used_this_month);
    if (!meta.has_api_key) showMessage('No JSEARCH_API_KEY in .env, so searches will fail until it is added.', true);
}

function renderUsage(pages) {
    document.getElementById('usage').textContent = `${pages} API page${pages === 1 ? '' : 's'} used this month`;
}

function renderStatusTabs(counts) {
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const tabs = [{ key: '', label: 'All', n: total }]
        .concat(state.statuses.map(s => ({ key: s, label: STATUS_LABELS[s] || s, n: counts[s] || 0 })));
    document.getElementById('statusTabs').innerHTML = tabs.map(t => `
        <span class="status-tab ${t.key === state.status ? 'active' : ''}" onclick="setStatusFilter('${t.key}')"${t.key ? `
              ondragover="dragOverStatus(event, this)" ondragleave="this.classList.remove('drop-here')"
              ondrop="dropOnStatus(event, '${t.key}')"` : ''}>
            ${esc(t.label)} (${t.n})
        </span>`).join('');
}

function setStatusFilter(status) {
    state.status = status;
    loadMeta();
    loadJobs();
}

// --- saved searches ------------------------------------------------------------

async function loadSearches() {
    state.searches = await api('/api/searches');
    const list = document.getElementById('savedSearches');
    if (state.searches.length === 0) {
        list.innerHTML = '<li class="empty">No saved searches yet.</li>';
        return;
    }
    list.innerHTML = state.searches.map(s => {
        const bits = [s.location, s.remote_only ? 'remote' : '', s.date_posted !== 'all' ? `posted: ${s.date_posted}` : '', s.employment_types]
            .filter(Boolean).join(' · ');
        return `
        <li class="${s.id === state.searchId ? 'active' : ''}" onclick="filterBySearch(${s.id})">
            <div class="saved-name">${esc(s.name)}</div>
            <div class="saved-meta">${esc(bits || 'any location')}<br>
                ${s.job_count} job${s.job_count === 1 ? '' : 's'} · ${s.last_run_at ? 'last run ' + esc(relativeDate(s.last_run_at)) : 'never run'}</div>
            <div class="saved-actions">
                <button class="small" onclick="event.stopPropagation(); runSearch(${s.id}, this)">Run</button>
                <button class="small secondary" onclick="event.stopPropagation(); editSearch(${s.id})">Edit</button>
                <button class="small danger" onclick="event.stopPropagation(); deleteSearch(${s.id})">Delete</button>
            </div>
        </li>`;
    }).join('');
}

function formParams() {
    return {
        query: document.getElementById('fQuery').value.trim(),
        location: document.getElementById('fLocation').value.trim(),
        remote_only: document.getElementById('fRemote').checked,
        date_posted: document.getElementById('fDatePosted').value,
        employment_types: document.getElementById('fType').value || null,
        num_pages: parseInt(document.getElementById('fPages').value, 10),
        name: document.getElementById('fName').value.trim(),
    };
}

// After a Check or search, bring the results (message + job list) into view.
function scrollToResults() {
    document.querySelector('main').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function reportRun(result) {
    renderUsage(result.pages_used_this_month);
    const skipped = result.outside_area
        ? ` Skipped ${result.outside_area} more than ${state.area.radius_miles} miles from ${state.area.home} (or not really remote).` : '';
    showMessage(`Found ${result.found} jobs: ${result.new} new, ${result.already_saved} already saved.${skipped}`);
    scrollToResults();
}

async function withBusy(button, fn) {
    const buttons = document.querySelectorAll('button');
    buttons.forEach(b => b.disabled = true);
    const original = button ? button.textContent : '';
    if (button) button.textContent = 'Searching...';
    try {
        await fn();
    } catch (e) {
        showMessage(e.message, true);
        scrollToResults();
    } finally {
        buttons.forEach(b => b.disabled = false);
        if (button) button.textContent = original;
        updateCheckSelectedButton();  // stays disabled when nothing is ticked
    }
}

// --- search tools sidebar (KAN-62) -----------------------------------------------------
// One search tool open at a time: opening one closes the others, and the open one moves to the bottom
// of the list (the closed ones stay above it, in the usual order). The sidebar itself can be hidden
// with the button left of "Job Search"; the open tool stays open while it's hidden. Nothing is
// remembered: the app always starts with the sidebar showing and every tool closed.
const SIDEBAR_PANELS = ['companiesPanel', 'jsearchPanel', 'profilePanel', 'skillsPanel'];

function togglePanel(id, open) {
    const panel = document.getElementById(id);
    const opening = open === undefined ? panel.classList.contains('collapsed') : !!open;
    for (const other of SIDEBAR_PANELS) {
        const p = document.getElementById(other);
        const isOpen = other === id && opening;
        p.classList.toggle('collapsed', !isOpen);
        p.classList.toggle('open-tool', isOpen);
    }
    if (opening) toggleSidebar(true);  // opening a tool from elsewhere in the page shows the sidebar
}

function restorePanels() {
    for (const id of SIDEBAR_PANELS) {
        const p = document.getElementById(id);
        p.classList.add('collapsed');
        p.classList.remove('open-tool');
    }
    toggleSidebar(true);
}

function toggleSidebar(show) {
    const layout = document.getElementById('layout');
    const showing = show === undefined ? layout.classList.contains('sidebar-hidden') : !!show;
    layout.classList.toggle('sidebar-hidden', !showing);
    const btn = document.getElementById('sidebarToggle');
    const label = showing ? 'Hide the search tools' : 'Show the search tools';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-expanded', showing ? 'true' : 'false');
}

// Editing a saved search reuses the search form: fill it in and swap the buttons.
function editSearch(searchId) {
    togglePanel('jsearchPanel', true);
    const s = state.searches.find(x => x.id === searchId);
    if (!s) return;
    document.getElementById('fEditId').value = s.id;
    document.getElementById('fQuery').value = s.query || '';
    document.getElementById('fLocation').value = s.location || '';
    document.getElementById('fRemote').checked = !!s.remote_only;
    document.getElementById('fDatePosted').value = s.date_posted || 'all';
    document.getElementById('fType').value = s.employment_types || '';
    document.getElementById('fPages').value = String(s.num_pages || 1);
    document.getElementById('fName').value = s.name || '';
    setSearchFormMode(true, s.name);
    const form = document.getElementById('searchForm').closest('.panel');
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    document.getElementById('fQuery').focus();
}

function setSearchFormMode(editing, name = '') {
    document.getElementById('searchFormTitle').textContent = editing ? `Edit saved search: ${name}` : 'New JSearch';
    document.getElementById('fNameLabel').textContent = editing ? 'Name' : 'Save as (optional)';
    document.getElementById('newSearchButtons').classList.toggle('hidden', editing);
    document.getElementById('editSearchButtons').classList.toggle('hidden', !editing);
    document.getElementById('searchForm').closest('.panel').classList.toggle('editing', editing);
}

function cancelSearchEdit() {
    document.getElementById('fEditId').value = '';
    document.getElementById('searchForm').reset();
    setSearchFormMode(false);
}

async function saveSearchEdits(button, runAfter) {
    const id = document.getElementById('fEditId').value;
    const params = formParams();
    if (!params.query) return showMessage('Enter something to search for.', true);
    if (runAfter) {
        await withBusy(button, async () => {
            await api(`/api/searches/${id}`, { method: 'PATCH', body: params });
            const result = await api(`/api/searches/${id}/run`, { method: 'POST' });
            cancelSearchEdit();
            state.searchId = +id;
            state.companyId = null;
            reportRun(result);
            await refreshAll();
        });
        return;
    }
    try {
        const s = await api(`/api/searches/${id}`, { method: 'PATCH', body: params });
        cancelSearchEdit();
        showMessage(`Saved changes to "${s.name}". Click Run to search with them.`);
        await loadSearches();
    } catch (e) {
        showMessage(e.message, true);
    }
}

async function saveAndRun(button) {
    const params = formParams();
    if (!params.query) return showMessage('Enter something to search for.', true);
    await withBusy(button, async () => {
        const search = await api('/api/searches', { method: 'POST', body: params });
        const result = await api(`/api/searches/${search.id}/run`, { method: 'POST' });
        state.searchId = search.id;
        state.companyId = null;
        document.getElementById('fName').value = '';
        reportRun(result);
        await refreshAll();
    });
}

async function quickSearch(button) {
    const params = formParams();
    if (!params.query) return showMessage('Enter something to search for.', true);
    await withBusy(button, async () => {
        const result = await api('/api/search', { method: 'POST', body: params });
        state.searchId = null;
        state.companyId = null;
        state.status = 'new';
        reportRun(result);
        await refreshAll();
    });
}

async function runSearch(searchId, button) {
    await withBusy(button, async () => {
        const result = await api(`/api/searches/${searchId}/run`, { method: 'POST' });
        state.searchId = searchId;
        state.companyId = null;
        reportRun(result);
        await refreshAll();
    });
}

async function deleteSearch(searchId) {
    const search = state.searches.find(s => s.id === searchId);
    if (!confirm(`Delete saved search "${search ? search.name : ''}"? Jobs it found stay in your list.`)) return;
    await api(`/api/searches/${searchId}`, { method: 'DELETE' });
    if (state.searchId === searchId) state.searchId = null;
    await refreshAll();
}

// Company list back to its defaults: no search text, all priorities, no JSearch / Career page filter,
// sorted by priority. (Ticked companies are left alone; "Filter: none" clears those.)
function resetCompanyFilters() {
    document.getElementById('companyFilter').value = '';
    document.getElementById('priorityFilter').value = '';
    state.companyKind = '';
    setCompanySort('priority');
}

// Job list back to its defaults: All tab, no text/work style/interest filter, not-a-fit hidden,
// newest found first, and no company or saved-search filter.
function resetJobFilters() {
    state.status = '';
    state.searchId = null;
    state.companyId = null;
    state.skill = null;
    document.getElementById('textFilter').value = '';
    document.getElementById('workModeFilter').value = '';
    document.getElementById('interestFilter').value = '';
    document.getElementById('hideNotFit').checked = true;
    document.getElementById('missingInfoFilter').checked = false;
    document.getElementById('sortJobs').value = 'found';
    refreshAll();
}

function filterBySearch(searchId) {
    state.searchId = state.searchId === searchId ? null : searchId;
    state.companyId = null;
    state.skill = null;
    renderSkills();
    loadSearches();
    loadCompanies();
    loadJobs();
}

// --- companies ---------------------------------------------------------------

// Company list order; remembered in this browser only (a viewing preference, not data).
function getCompanySort() {
    try { return localStorage.getItem('companySort') || 'priority'; } catch (e) { return 'priority'; }
}

function setCompanySort(value) {
    try { localStorage.setItem('companySort', value); } catch (e) { /* private window etc. */ }
    loadCompanies();
}

// Retirement + PTO + Bonus, her three benefit ratings (commute depends on the job, not the company).
function benefitsTotal(c) {
    const b = c.benefits || {};
    const parts = [b.retirement_score, b.pto_score, b.bonus_score].filter(v => v !== null && v !== undefined);
    return parts.length ? parts.reduce((a, v) => a + v, 0) : null;
}

function sortCompanies(companies, how) {
    const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    if (how === 'name') return companies.sort(byName);
    if (how === 'checked_old' || how === 'checked_new') {  // KAN-38; never-checked ones count as oldest
        const when = c => c.checked_at ? new Date(c.checked_at).getTime() : -Infinity;
        const dir = how === 'checked_old' ? 1 : -1;
        return companies.sort((a, b) => (when(a) === when(b) ? 0 : (when(a) < when(b) ? -dir : dir)) || byName(a, b));
    }
    if (how === 'score') {
        return companies.sort((a, b) => {
            const sa = benefitsTotal(a), sb = benefitsTotal(b);
            if (sa === null || sb === null) return (sa === null) - (sb === null) || byName(a, b);
            return sb - sa || byName(a, b);
        });
    }
    return companies;  // the server already sorts by priority, then name
}

async function loadCompanies() {
    const how = getCompanySort();
    document.getElementById('companySort').value = how;
    state.companies = sortCompanies(await api('/api/companies'), how);
    renderCompanies();
}

// Company search box: the name (or priority) contains what's typed, ignoring case and punctuation,
// so "childrens" finds Nationwide Children's and "jp" finds JPMorgan Chase.
function companyMatches(name, query) {
    const clean = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    return !query || clean(name).includes(clean(query));
}

// Priority choices for the dropdown, built once from the app's priority list.
function fillPriorityFilter() {
    const select = document.getElementById('priorityFilter');
    if (select.options.length > 1 || !state.priorities) return;
    select.innerHTML = '<option value="">All priorities</option>' +
        Object.entries(state.priorities).map(([key, label]) => `<option value="${esc(key)}">${esc(label)}</option>`).join('') +
        '<option value="none">No priority</option>';
}

function renderCompanies() {
    const list = document.getElementById('companyList');
    if (state.companies.length === 0) {
        list.innerHTML = '<li class="empty">No companies yet. Click + Add.</li>';
        return;
    }
    updateCheckSelectedButton();
    fillPriorityFilter();
    showCompanyKind();
    const query = document.getElementById('companyFilter').value.trim();
    const priority = document.getElementById('priorityFilter').value;
    // The text box matches the name or the priority label ("m" finds Liberty Mutual and Medium companies);
    // the dropdown narrows to one priority.
    const shown = state.companies.filter(c => {
        const label = c.priority ? (state.priorities[c.priority] || '') : '';
        if (!companyKindMatches(c)) return false;
        if (priority === 'none' ? c.priority : priority && String(c.priority) !== priority) return false;
        return companyMatches(c.name, query) || (label && companyMatches(label, query));
    });
    if (shown.length === 0) {
        const kind = { jsearch: ' searched through JSearch', career: ' with a careers page the app searches' }[state.companyKind] || '';
        list.innerHTML = `<li class="empty">No company${kind} matches${query ? ` “${esc(query)}”` : ''}${priority ? ' at that priority' : ''}.</li>`;
        return;
    }
    list.innerHTML = shown.map(c => {
        const bits = [
            c.priority ? (state.priorities[c.priority] || `P${c.priority}`) : '',
            c.rating ? `★ ${c.rating}` : '',
            c.keywords ? `+ ${c.keywords}` : '',
        ].filter(Boolean).join(' · ');
        return `
        <li class="${c.id === state.companyId ? 'active' : ''}" onclick="filterByCompany(${c.id})" title="${esc(c.notes || '')}">
            <div class="saved-name"><input type="checkbox" class="pick" ${state.selectedCompanies.has(c.id) ? 'checked' : ''}
                onclick="event.stopPropagation(); toggleCompanySelected(${c.id}, this.checked)" aria-label="Select ${esc(c.name)}">${companyNameHtml(c)}<span class="ats-tag ${c.ats === 'search' ? 'quota' : ''}">${esc(state.atsLabels[c.ats] || c.ats)}</span></div>
            ${scoreLine(c.benefits)}
            <div class="saved-meta">${esc(bits)}<br>
                ${c.job_count} job${c.job_count === 1 ? '' : 's'} · ${c.checked_at ? 'checked ' + esc(relativeDate(c.checked_at)) : 'never checked'}</div>
            <div class="saved-actions">
                <button class="small" onclick="event.stopPropagation(); checkCompany(${c.id}, this)">Check</button>
                <button class="small secondary" onclick="event.stopPropagation(); markSearched(${c.id})"
                        title="You searched this company's site yourself: counts as checked today">Searched</button>
                <button class="small secondary" onclick="event.stopPropagation(); openBenefits(${esc(JSON.stringify(c.name))})">Benefits</button>
                <button class="small secondary" onclick="event.stopPropagation(); editCompany(${c.id})">Edit</button>
                <button class="small danger" onclick="event.stopPropagation(); deleteCompany(${c.id})">Delete</button>
            </div>
        </li>`;
    }).join('');
}

// She searched the company's site herself (KAN-37): "checked" shows today, with Undo for a slip.
async function markSearched(companyId) {
    const c = state.companies.find(x => x.id === companyId);
    try {
        const r = await api(`/api/companies/${companyId}/searched`, { method: 'POST', body: {} });
        await loadCompanies();
        showMessage(`Marked ${c ? c.name : 'the company'} as searched today.`, false, {
            label: 'Undo',
            run: async () => {
                try {
                    await api(`/api/companies/${companyId}/searched`, { method: 'POST', body: { undo_to: r.previous } });
                    await loadCompanies();
                } catch (e) {
                    showMessage(e.message, true);
                }
            },
        });
    } catch (e) {
        showMessage(e.message, true);
    }
}

// The company name opens its careers page in a new window (KAN-32); the rest of the row still
// filters the jobs list. Only web addresses become links.
function companyNameHtml(c) {
    const url = (c.careers_url || '').trim();
    if (!/^https?:\/\//i.test(url)) return esc(c.name);
    return `<a class="company-link" href="${esc(url)}" target="_blank" rel="noopener"
        onclick="event.stopPropagation()" title="Open the careers page in a new window">${esc(c.name)}</a>`;
}

function filterByCompany(companyId) {
    state.companyId = state.companyId === companyId ? null : companyId;
    state.searchId = null;
    state.skill = null;
    renderSkills();
    loadSearches();
    loadCompanies();
    loadJobs();
}

function showCompanyForm(company = null) {
    togglePanel('companiesPanel', true);
    const defaults = state.companyDefaults || {};
    const ats = document.getElementById('cAts');
    ats.innerHTML = '<option value="">Auto-detect from URL</option>' + Object.entries(state.atsLabels)
        .map(([key, label]) => `<option value="${esc(key)}">${esc(label)}${key === 'search' ? ' (uses API quota)' : ''}</option>`).join('');
    const priority = document.getElementById('cPriority');
    priority.innerHTML = '<option value="">—</option>' + Object.entries(state.priorities)
        .map(([key, label]) => `<option value="${esc(key)}">${esc(label)}</option>`).join('');

    document.getElementById('cId').value = company ? company.id : '';
    document.getElementById('cName').value = company ? company.name : '';
    document.getElementById('cUrl').value = company ? (company.careers_url || '') : '';
    ats.value = company ? company.ats : '';
    document.getElementById('cToken').value = company ? (company.ats_token || '') : '';
    priority.value = company && company.priority ? company.priority : '';
    document.getElementById('cRating').value = company && company.rating ? company.rating : '';
    document.getElementById('cKeywords').value = company ? (company.keywords || '') : (defaults.keywords || '');
    document.getElementById('cLocations').value = company ? (company.locations || '') : (defaults.locations || '');
    document.getElementById('cNotes').value = company ? (company.notes || '') : '';
    document.getElementById('cKeywordsHint').textContent =
        `Searched in addition to the default: ${state.defaultKeywords || '(none set)'}`;
    updateTokenHint();
    document.getElementById('cSaveBtn').textContent = company ? 'Save changes' : 'Add company';
    document.getElementById('companyForm').classList.remove('hidden');
    document.getElementById('cName').focus();
}

function updateTokenHint() {
    const ats = document.getElementById('cAts').value;
    const token = document.getElementById('cToken');
    token.disabled = !ats || ats === 'search' || ats === 'amazon';
    if (token.disabled && !ats) token.value = '';
    document.getElementById('cTokenHint').textContent = ats
        ? `Board ID: ${state.atsHints[ats] || ''}`
        : 'Job board and board ID are filled in from the URL when you save.';
}

function hideCompanyForm() {
    document.getElementById('companyForm').classList.add('hidden');
}

function editCompany(companyId) {
    showCompanyForm(state.companies.find(c => c.id === companyId));
}

async function saveCompany(button) {
    const id = document.getElementById('cId').value;
    const body = {
        name: document.getElementById('cName').value.trim(),
        careers_url: document.getElementById('cUrl').value.trim(),
        keywords: document.getElementById('cKeywords').value.trim(),
        locations: document.getElementById('cLocations').value.trim(),
        notes: document.getElementById('cNotes').value.trim(),
        priority: document.getElementById('cPriority').value,
        rating: document.getElementById('cRating').value,
        // Blank job board = detect it from the URL on the server.
        ats: document.getElementById('cAts').value,
        ats_token: document.getElementById('cToken').value.trim(),
    };
    if (!body.name) return showMessage('Enter a company name.', true);
    button.disabled = true;
    try {
        const company = await api(id ? `/api/companies/${id}` : '/api/companies', {
            method: id ? 'PATCH' : 'POST', body,
        });
        hideCompanyForm();
        showMessage(`${company.name} saved (reads openings from ${state.atsLabels[company.ats] || company.ats}).`);
        await loadCompanies();
    } catch (e) {
        showMessage(e.message, true);
    } finally {
        button.disabled = false;
    }
}

async function deleteCompany(companyId) {
    const company = state.companies.find(c => c.id === companyId);
    if (!confirm(`Remove ${company ? company.name : 'this company'}? Jobs already saved stay in your list.`)) return;
    await api(`/api/companies/${companyId}`, { method: 'DELETE' });
    if (state.companyId === companyId) state.companyId = null;
    await refreshAll();
}

async function checkCompany(companyId, button) {
    await withBusy(button, async () => {
        const result = await api(`/api/companies/${companyId}/check`, { method: 'POST' });
        state.companyId = companyId;
        state.searchId = null;
        reportRun(result);
        await refreshAll();
    });
}

async function saveArea() {
    try {
        const r = await api('/api/settings/area', { method: 'PUT', body: {
            home: document.getElementById('areaHome').value, radius_miles: document.getElementById('areaRadius').value } });
        state.area = r;
        showMessage(`On-site and hybrid jobs will be kept within ${r.radius_miles} miles of ${r.home}. Remote jobs are always kept.`);
    } catch (e) {
        showMessage(e.message, true);
    }
}

async function saveDefaultKeywords() {
    const input = document.getElementById('defaultKeywords');
    try {
        const r = await api('/api/settings/default_keywords', { method: 'PUT', body: { default_keywords: input.value } });
        state.defaultKeywords = input.value = r.default_keywords;
        showMessage(`Every company will now be searched for: ${r.default_keywords}.`);
        await loadCompanies();
    } catch (e) {
        showMessage(e.message, true);
    }
}

function toggleCompanySelected(companyId, checked) {
    if (checked) state.selectedCompanies.add(companyId);
    else state.selectedCompanies.delete(companyId);
    updateCheckSelectedButton();
}

// "Filter: JSearch · Career page · none" (KAN-33). Career page also ticks those companies (checking them is
// free); JSearch only filters (checking those uses API quota). none shows them all and clears the ticks.
function companyKindMatches(c) {
    if (state.companyKind === 'jsearch') return c.ats === 'search';
    if (state.companyKind === 'career') return c.ats !== 'search';
    return true;
}

function setCompanyKind(kind) {
    state.companyKind = kind;
    if (kind === 'career') state.selectedCompanies = new Set(state.companies.filter(companyKindMatches).map(c => c.id));
    if (!kind) state.selectedCompanies = new Set();
    loadCompanies();
}

function showCompanyKind() {
    document.querySelectorAll('#companyKindLinks a').forEach(a =>
        a.classList.toggle('active', a.dataset.kind === (state.companyKind || '') && !!state.companyKind));
}

function updateCheckSelectedButton() {
    // Drop ticks for companies that were deleted.
    const ids = new Set(state.companies.map(c => c.id));
    state.selectedCompanies.forEach(id => { if (!ids.has(id)) state.selectedCompanies.delete(id); });
    const btn = document.getElementById('checkSelectedBtn');
    const n = state.selectedCompanies.size;
    btn.textContent = n ? `Check selected (${n})` : 'Check selected';
    btn.disabled = n === 0;
}

function checkAllCompanies(button) {
    if (state.companies.length === 0) return showMessage('Add a company first.', true);
    return checkCompanies(state.companies, button, true);
}

function checkSelectedCompanies(button) {
    const picked = state.companies.filter(c => state.selectedCompanies.has(c.id));
    if (picked.length === 0) return showMessage('Tick the companies to check first.', true);
    return checkCompanies(picked, button, false);
}

async function checkCompanies(companies, button, askAboutQuota) {
    // Direct career-site checks are free; JSearch ones cost a request each.
    const quotaCompanies = companies.filter(c => c.ats === 'search');
    let includeQuota = true;
    if (quotaCompanies.length && askAboutQuota) {
        includeQuota = confirm(
            `${companies.length - quotaCompanies.length} companies are checked directly on their career sites (free).\n\n` +
            `${quotaCompanies.length} more can only be checked through JSearch, about 1 API request each.\n\n` +
            `OK = check all of them   ·   Cancel = only the free ones`);
    } else if (quotaCompanies.length) {
        // She picked these on purpose; just confirm the cost.
        includeQuota = confirm(`${quotaCompanies.length} of the selected companies use JSearch ` +
            `(about 1 API request each): ${quotaCompanies.map(c => c.name).join(', ')}.\n\nOK = include them   ·   Cancel = skip them`);
    }
    const toCheck = companies.filter(c => c.ats !== 'search' || includeQuota);
    if (toCheck.length === 0) return;
    await withBusy(button, async () => {
        let found = 0, added = 0, failed = [];
        for (const c of toCheck) {
            button.textContent = `Checking ${c.name}...`;
            try {
                const r = await api(`/api/companies/${c.id}/check`, { method: 'POST' });
                found += r.found;
                added += r.new;
                renderUsage(r.pages_used_this_month);
            } catch (e) {
                failed.push(`${c.name} (${e.message})`);
            }
        }
        state.companyId = null;
        state.searchId = null;
        state.status = 'new';
        await refreshAll();
        showMessage(`Checked ${toCheck.length} companies: ${found} matching jobs, ${added} new.` +
            (failed.length ? ` Failed: ${failed.join('; ')}` : ''), failed.length > 0);
        scrollToResults();
    });
}

// --- jobs ------------------------------------------------------------------

let loadTimer = null;
function debouncedLoadJobs() {
    clearTimeout(loadTimer);
    loadTimer = setTimeout(loadJobs, 250);
}

async function loadJobs() {
    const params = new URLSearchParams();
    if (state.status) params.append('status', state.status);
    if (state.searchId) params.append('search_id', state.searchId);
    if (state.companyId) params.append('company_id', state.companyId);
    if (state.skill) params.append('skill', state.skill.key);
    const text = document.getElementById('textFilter').value.trim();
    if (text) params.append('q', text);
    const workMode = document.getElementById('workModeFilter').value;
    if (workMode) params.append('work_mode', workMode);
    const interest = document.getElementById('interestFilter').value;
    if (interest) params.append('interest', interest);
    if (document.getElementById('hideNotFit').checked) params.append('hide_not_fit', '1');
    // "Missing information" (KAN-34): New, Interested and Applied jobs with no description or missing benefits.
    const missingInfo = document.getElementById('missingInfoFilter').checked;
    if (missingInfo) params.append('missing_info', '1');
    params.append('sort', document.getElementById('sortJobs').value);

    const chip = document.getElementById('searchFilterChip');
    const search = state.searches.find(s => s.id === state.searchId);
    const company = state.companies.find(c => c.id === state.companyId);
    if (search) {
        chip.textContent = `Search: ${search.name} ✕`;
        chip.onclick = () => filterBySearch(search.id);
        chip.classList.remove('hidden');
    } else if (company) {
        chip.textContent = `Company: ${company.name} ✕`;
        chip.onclick = () => filterByCompany(company.id);
        chip.classList.remove('hidden');
    } else if (state.skill) {
        chip.textContent = `Asks for: ${state.skill.name} ✕`;
        chip.onclick = () => filterBySkill(state.skill.key);
        chip.classList.remove('hidden');
    } else {
        chip.classList.add('hidden');
    }

    const jobs = await api(`/api/jobs?${params}`);
    const list = document.getElementById('jobList');
    state.listedJobs = jobs;
    const fillBtn = document.getElementById('fillDescBtn');
    const reloadable = jobs.filter(j => !j.has_description && j.apply_link).length;
    fillBtn.classList.toggle('hidden', !missingInfo || !reloadable || !!fillBtn.dataset.busy);
    if (!fillBtn.dataset.busy) fillBtn.textContent = `Reload these ${reloadable} from their listings`;
    // The ranking button shows on the Interested tab; its counts change as jobs are marked Interested.
    loadRankStatus().catch(() => {});
    renderNotFitCounts(jobs);
    if (jobs.length === 0) {
        list.innerHTML = '<div class="panel empty">No jobs match. Run a search to add some.</div>';
        return;
    }
    list.innerHTML = jobs.map(renderJobSummary).join('');
    if (state.openJobId && jobs.some(j => j.id === state.openJobId)) openJob(state.openJobId, false);
}

// A closed job (KAN-65), laid out as in Jen's mockup: company, title, reference number (KAN-70), location, pay and
// status on the left; Interest
// and the rank numbers in the middle; the tags, the listing's benefits and the dates for its status on the right.
// Nothing on it is a link or a button: clicking anywhere opens the job, and dragging it onto one of the status
// tabs above the list changes its status (asking the same things the Status dropdown asks).
function renderJobSummary(job) {
    const salary = salaryText(job);
    const interest = job.status !== 'new' && job.interest_level ? `<div class="jc-interest">
            <span class="jc-label">Interest</span>
            <span class="interest-pill ${esc(job.interest_level)}">${esc(INTEREST_LABELS[job.interest_level] || job.interest_level)}</span>
        </div>` : '';
    const r = job.rank, num = n => (n === null || n === undefined) ? '–' : n;
    const ranks = hasRank(job) ? `<div class="jc-ranks" title="Rank 1 = best fit">
            <div>Overall: ${num(r.overall)}</div>
            <div><span class="jc-rank-label">Qualify</span>: ${num(r.qualify)}</div>
            <div><span class="jc-rank-label">Interest</span>: ${num(r.interest)}</div>
            <div>Salary Rating: ${num(r.salary)}</div>
        </div>` : '';
    const dates = closedCardDates(job);
    return `
    <div class="job status-${esc(job.status)}${closingSoon(job) ? ' closing-soon' : ''}" id="job-${job.id}"
         draggable="true" ondragstart="dragJob(event, ${job.id}, '${esc(job.status)}')" ondragend="dragJobEnd()">
        <div class="job-summary" onclick="toggleJob(${job.id})">
            <div class="jc-main">
                <div class="jc-company">${esc(job.company || 'Unknown company')}</div>
                <div class="job-title">${esc(job.title)}</div>
                ${job.req_number ? `<div class="jc-ref">${esc(job.req_number)}</div>` : ''}
                ${job.location ? `<div class="jc-location">${esc(job.location)}</div>` : ''}
                ${salary ? `<div class="salary" title="${esc(job.salary_text || '')}">${esc(salary)}</div>` : ''}
                <div class="jc-status"><span class="jc-label">Status</span>${esc(STATUS_LABELS[job.status] || job.status)}</div>
            </div>
            <div class="jc-middle">${interest}${ranks}</div>
            <div class="jc-side">
                <div class="jc-side-top">
                    <div class="oj-tags">${listingTagsHtml(job, true)}</div>
                    ${listingBenefitsHtml(job, true)}
                </div>
                ${dates.length ? `<dl class="jc-dates">${dates.map(([label, value]) =>
                    `<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`).join('')}</dl>` : ''}
            </div>
        </div>
        <div class="job-detail hidden" id="detail-${job.id}" onclick="closeOnBackground(event, ${job.id})"></div>
    </div>`;
}

// The dates at the bottom right of a closed card, by status (KAN-65): [label, html] pairs.
//   New, Interested, Not a fit: Date Posted and Closing Date
//   Applied: Resume Submitted, and Cover Letter Submitted when a cover letter was sent
//   Rejected: Response to Resume
//   Interviewing: every interview dated today or later; when they're all in the past, only the last one
//   Offer, Offer Declined and Accepted: Offer Extended
function closedCardDates(job) {
    const date = iso => iso ? esc(shortDate(iso)) : NOT_SPECIFIED;
    switch (job.status) {
        case 'new': case 'interested': case 'not_a_fit':
            return [['Date Posted', date(job.posted_at)],
                    ['Closing Date', closingDays(job.closes_at) === null ? NOT_SPECIFIED : date(job.closes_at)]];
        case 'applied':
            return [['Resume Submitted', date(job.resume_submitted)]]
                .concat(job.resume_submitted && job.cover_letter ? [['Cover Letter Submitted', date(job.resume_submitted)]] : []);
        case 'rejected':
            return [['Response to Resume', date(job.response_date)]];
        case 'interviewing': {
            const today = todayIso();
            const dated = [1, 2, 3, 4].filter(n => job[`interview${n}_at`])
                .map(n => [`Interview ${n}`, job[`interview${n}_at`]]);
            if (!dated.length) return [['Interview 1', NOT_SPECIFIED]];
            const coming = dated.filter(([, at]) => at.slice(0, 10) >= today);
            return (coming.length ? coming : dated.slice(-1)).map(([label, at]) => [label, date(at)]);
        }
        case 'offer': case 'offer_declined': case 'accepted':
            return [['Offer Extended', date(job.offer_extended)]];
        default:
            return [];
    }
}

// Dragging a closed job onto a status tab (KAN-65). The tabs light up while a job is being dragged.
state.draggedJob = null;

function dragJob(event, jobId, status) {
    state.draggedJob = { id: jobId, status };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(jobId));
    document.getElementById('statusTabs').classList.add('dragging');
}

function dragJobEnd() {
    state.draggedJob = null;
    document.getElementById('statusTabs').classList.remove('dragging');
    document.querySelectorAll('.status-tab.drop-here').forEach(t => t.classList.remove('drop-here'));
}

function dragOverStatus(event, tab) {
    if (!state.draggedJob) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    tab.classList.add('drop-here');
}

async function dropOnStatus(event, status) {
    event.preventDefault();
    const job = state.draggedJob;
    dragJobEnd();
    if (!job || job.status === status) return;
    await setStatus(job.id, status, job.status);
}

function toggleJob(jobId) {
    const detail = document.getElementById(`detail-${jobId}`);
    if (!detail.classList.contains('hidden')) {
        detail.classList.add('hidden');
        const card = document.getElementById(`job-${jobId}`);
        card.classList.remove('open');
        card.draggable = true;
        state.openJobId = null;
        return;
    }
    openJob(jobId, true);
}

// --- an open job (KAN-58) --------------------------------------------------------------------------
// An open job replaces its card in the list with Jen's layout. Her names for the parts (used in the jiras
// and in this code; never shown on screen): the Job listing box (top left), the Ranking summary box and the
// Opportunity timeline box (top right), then the toggles: Notes, Job Description, Ranking, Application
// Details, Interview Details and Offer Details. Toggles start closed each time a job is opened and only one
// is open at a time; closed ones sit on one line, above the open one. Each box's Edit swaps for
// Save Details / Cancel. Clicking the company name or job title closes the job again.

state.openToggle = { jobId: null, name: null };
state.openJobData = null;

const JOB_TOGGLES = [['notes', 'Notes'], ['description', 'Job Description'], ['ranking', 'Ranking'],
                     ['application', 'Application Details'], ['interview', 'Interview Details'],
                     ['offer', 'Offer Details']];

async function openJob(jobId, closeOthers) {
    if (closeOthers) {
        document.querySelectorAll('.job-detail').forEach(d => d.classList.add('hidden'));
        document.querySelectorAll('.job.open').forEach(j => { j.classList.remove('open'); j.draggable = true; });
    }
    const fresh = closeOthers || state.openToggle.jobId !== jobId;
    state.openJobId = jobId;
    const card = document.getElementById(`job-${jobId}`);
    const detail = document.getElementById(`detail-${jobId}`);
    if (!card || !detail) return;
    if (fresh || !detail.innerHTML.trim()) detail.innerHTML = '<div class="empty">Loading...</div>';
    card.classList.add('open');
    card.draggable = false;
    detail.classList.remove('hidden');
    // The list's copy has the rank and the tags' facts; the job's own copy has everything else.
    const listed = (state.listedJobs || []).find(j => j.id === jobId) || {};
    const job = { ...listed, ...await api(`/api/jobs/${jobId}`) };
    if (state.openJobId !== jobId) return;   // another job was opened meanwhile
    if (fresh) state.openToggle = { jobId, name: null };
    // A new listing link whose description couldn't be read: open the description, where the paste box is.
    if (state.pasteOpenFor === jobId) state.openToggle.name = 'description';
    state.openJobData = job;
    detail.innerHTML = `
        <div class="open-job">
            <div class="oj-top">
                ${listingBoxHtml(job)}
                <div class="oj-right">
                    ${rankSummaryHtml(job)}
                    ${timelineHtml(job)}
                </div>
            </div>
            <div class="oj-toggles" id="toggles-${job.id}">${togglesHtml(job)}</div>
        </div>`;
    afterToggles(job);
    // No description yet: try the listing once on its own; if that fails it can be pasted in.
    if (!hasDescription(job) && safeUrl(job.apply_link) && !state.autoReloaded.has(job.id)) {
        state.autoReloaded.add(job.id);
        autoFillDescription(job.id);
    }
}

// Clicking the open job's green background (not a box inside it) closes the job (KAN-65).
function closeOnBackground(event, jobId) {
    if (event.target.closest('.oj-box')) return;
    toggleJob(jobId);
}

// Open one toggle (closing the one that was open), or close it when it's the open one.
function setJobToggle(jobId, name) {
    const job = state.openJobData;
    if (!job || job.id !== jobId) return;
    state.openToggle = { jobId, name: state.openToggle.name === name ? null : name };
    if (name === 'description' && state.openToggle.name === null) state.pasteOpenFor = null;
    document.getElementById(`toggles-${jobId}`).innerHTML = togglesHtml(job);
    afterToggles(job);
}

function afterToggles(job) {
    if (state.openToggle.name === 'ranking') loadMatch(job.id).catch(e => showMessage(e.message, true));
}

function hasRank(job) {
    return isRanked(job) && !!job.rank && job.rank.overall !== null && job.rank.overall !== undefined;
}

// Which toggles this job has, in their order.
function jobToggles(job) {
    const shows = {
        notes: true,
        description: true,
        ranking: ['new', 'interested'].includes(job.status) && hasRank(job),
        application: !!job.resume_submitted,
        interview: !!job.interview1_at,
        offer: !!job.offer_extended,
    };
    return JOB_TOGGLES.filter(([key]) => shows[key]);
}

// The Edit / Save Details / Cancel buttons at the top right of a box.
function boxButtons(boxId, saveCall) {
    return `<span class="box-buttons">
        <button class="small secondary edit-btn" onclick="setEditing('${boxId}', true)">Edit</button>
        <span class="save-buttons">
            <button class="small" onclick="${saveCall}">Save Details</button>
            <button class="small secondary" onclick="setEditing('${boxId}', false)">Cancel</button>
        </span>
    </span>`;
}

// A box's values to start its Edit form with: listing fields are only sent when changed, so ones that
// weren't touched keep updating from the site.
function initialAttr(values) {
    return `data-initial="${esc(JSON.stringify(values))}"`;
}

// Save Details for any box: every input with a data-field inside it.
async function saveBox(jobId, boxId, message) {
    const box = document.getElementById(boxId);
    const initial = JSON.parse(box.dataset.initial || '{}');
    const same = (a, b) => String(a).replace(/\s+/g, ' ').trim() === String(b).replace(/\s+/g, ' ').trim();
    const body = {};
    box.querySelectorAll('.edit-form [data-field]').forEach(el => {
        const name = el.dataset.field;
        const value = el.type === 'checkbox' ? el.checked : el.value;
        if (!(name in initial) || !same(value, initial[name])) body[name] = value;
    });
    if ('title' in body && !body.title.trim()) {
        showMessage("The job title can't be blank.", true);
        return;
    }
    if (!Object.keys(body).length) { setEditing(boxId, false); return; }
    try {
        await api(`/api/jobs/${jobId}`, { method: 'PATCH', body });
        if ('offer_status' in body) await loadMeta();   // Offer Status can move the job (KAN-60): status counts
        await loadJobs();
        showMessage(message);
    } catch (e) {
        showMessage(e.message, true);
    }
}

function editedMark(job, key) {
    const edited = JSON.parse(job.edited_fields || '[]');
    return edited.includes(key) ? ' <span class="edited" title="Changed by hand; checks won’t overwrite it">edited</span>' : '';
}

const NOT_SPECIFIED = '<span class="not-specified">not specified</span>';

// "FULL_TIME" -> "Full Time"
function employmentLabel(text) {
    return String(text || '').replace(/[_-]+/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}

// Tags, in Jen's order: work style, Full Time / Contractor, Added by Hand, where it was found, then the others.
function listingTagsHtml(job, closed = false) {
    const mode = job.work_mode || 'unknown';
    const guessed = job.work_mode && job.work_mode_source === 'description';
    const modeTip = !job.work_mode ? 'Work style not stated on the listing: check it, then set it with Edit'
        : guessed ? 'Mentioned in the description; check the listing to confirm' : 'Listed on the posting';
    const found = job.found_where || job.publisher;
    const missing = job.missing_benefits || [];
    const tags = [
        `<span class="work-mode ${esc(mode)}" title="${modeTip}">${esc(WORK_MODE_LABELS[mode] || 'Unknown')}${guessed ? '?' : ''}</span>`,
        job.employment_type ? `<span class="badge">${esc(employmentLabel(job.employment_type))}</span>` : '',
        job.added_by_hand ? '<span class="badge by-hand" title="Added from its listing link">Added by Hand</span>' : '',
        found ? `<span class="badge found" title="Where this job was found">${esc(found)}</span>` : '',
        hasDescription(job) ? '' : '<span class="badge no-desc" title="No job description saved yet">No description</span>',
        missing.length ? `<span class="badge no-desc" title="Add them with the BENEFITS link">${missing.length === 4
            ? 'No benefits' : 'No ' + esc(missing.join(', '))} rating${missing.length === 1 ? '' : 's'}</span>` : '',
        job.status === 'not_a_fit' ? (closed ? notFitText(job) : notFitTag(job)) : '',
    ];
    return tags.filter(Boolean).join('');
}

// The benefits the listing mentions, as a list. On an open job the BENEFITS title opens the company's Benefits
// window; on a closed card (closed = true) it's plain text.
function listingBenefitsHtml(job, closed = false) {
    const tags = job.benefit_tags || [];
    const title = job.company && !closed
        ? `<a class="oj-benefits-title" onclick="openBenefits(${esc(JSON.stringify(job.company))}, ${job.id})"
              title="Open the ${esc(job.company)} - Benefits window">Benefits</a>`
        : '<span class="oj-benefits-title">Benefits</span>';
    return `<div class="oj-benefits">
        ${title}
        ${tags.length ? `<ul>${tags.map(t => `<li title="${esc(t.quote)}">✓ ${esc(t.label)}</li>`).join('')}</ul>`
                      : '<div class="hint">None mentioned in the listing</div>'}
    </div>`;
}

// Interest: High (red), Medium (orange), Low (gray), or an empty white box. Not on New jobs.
function interestSelectHtml(job) {
    const value = job.interest_level || '';
    return `<label class="oj-field">Interest
        <select class="interest-select ${esc(value)}" onchange="updateJob(${job.id}, { interest_level: this.value || null })">
            <option value=""></option>
            ${Object.entries(INTEREST_LABELS).map(([key, label]) =>
                `<option value="${key}" ${key === value ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
    </label>`;
}

// Job listing box (top left).
function listingBoxHtml(job) {
    const id = job.id, boxId = `listing-${id}`, v = k => esc(job[k] || '');
    const pay = job.salary_text || salaryText(job);
    const shownPay = salaryText(job);
    const field = (k, label, input) => `<label>${label}${editedMark(job, k)} ${input}</label>`;
    const initial = { title: job.title || '', company: job.company || '', req_number: job.req_number || '',
                      pay: pay || '', work_mode: job.work_mode || '', location: job.location || '' };
    const saveCompany = job.company && !job.saved_company_id
        ? `<button type="button" class="save-co-plus" title="Save Company" aria-label="Save Company"
               onclick="saveJobCompany(event, ${id})">+</button>` : '';
    return `
        <div class="oj-box oj-listing job-edit" id="${boxId}" ${initialAttr(initial)}>
            <div class="job-edit-head">
                <div class="oj-company">${saveCompany}<span class="oj-close" title="Click to close this job"
                    onclick="toggleJob(${id})">${esc(job.company || 'Unknown company')}</span></div>
                ${boxButtons(boxId, `saveBox(${id}, '${boxId}', 'Job details saved.')`)}
            </div>
            <div class="oj-listing-body details-view-box">
                <div class="oj-listing-main">
                    <div class="oj-title oj-close" title="Click to close this job" onclick="toggleJob(${id})">${esc(job.title)}</div>
                    ${job.req_number ? `<div>${esc(job.req_number)}</div>` : ''}
                    ${job.location ? `<div>${esc(job.location)}</div>` : ''}
                    ${shownPay ? `<div class="salary" title="${esc(job.salary_text || '')}">${esc(shownPay)}</div>` : ''}
                    <label class="oj-field">Status
                        <select onchange="changeStatus(${id}, this, '${esc(job.status)}')">
                            ${state.statuses.map(s => `<option value="${s}" ${s === job.status ? 'selected' : ''}>${esc(STATUS_LABELS[s] || s)}</option>`).join('')}
                        </select>
                    </label>
                    ${job.status === 'new' ? '' : interestSelectHtml(job)}
                </div>
                <div class="oj-listing-side">
                    <div class="oj-tags">${listingTagsHtml(job)}</div>
                    ${listingBenefitsHtml(job)}
                </div>
            </div>
            <div class="edit-form">
                <div class="edit-grid">
                    ${field('company', 'Company', `<input data-field="company" maxlength="200" value="${v('company')}">`)}
                    ${field('title', 'Job Title', `<input data-field="title" maxlength="300" value="${v('title')}" required>`)}
                    ${field('req_number', 'Reference Number', `<input data-field="req_number" maxlength="100" value="${v('req_number')}">`)}
                    ${field('location', 'Location', `<input data-field="location" maxlength="200" value="${v('location')}">`)}
                    ${field('pay', 'Pay', `<input data-field="pay" maxlength="100" value="${esc(pay || '')}" placeholder="e.g. $85,000 - $100,000">`)}
                    ${field('work_mode', 'Work Style', `<select data-field="work_mode">
                        ${[['', 'Unknown'], ['remote', 'Remote'], ['hybrid', 'Hybrid'], ['onsite', 'On-site']].map(([val, label]) =>
                            `<option value="${val}" ${(job.work_mode || '') === val ? 'selected' : ''}>${label}</option>`).join('')}
                    </select>`)}
                    <label>Where was this job found? <input data-field="found_where" maxlength="50" value="${v('found_where')}"
                        placeholder="e.g. LinkedIn alert, Indeed, friend's referral"></label>
                </div>
            </div>
        </div>`;
}

// Ranking summary box (top right): the job's rank numbers, or "Not ranked".
function rankSummaryHtml(job) {
    if (!hasRank(job)) return '<div class="oj-box oj-ranks not-ranked">Not ranked</div>';
    const r = job.rank;
    const num = n => (n === null || n === undefined) ? '–' : n;
    const link = (kind, label, value) => value === null || value === undefined
        ? `<span class="oj-rank-label">${label}</span>: –`
        : `<a class="oj-rank-label" title="${INSIGHTS_TITLES[kind]}" onclick="showRankSummary(event, ${job.id}, '${kind}')">${label}</a>: ${value}`;
    return `<div class="oj-box oj-ranks" title="Rank 1 = best fit">
        <span class="oj-overall">Overall: ${num(r.overall)}</span>
        <span>${link('qualify', 'Qualify', r.qualify)}</span>
        <span>${link('interest', 'Interest', r.interest)}</span>
        <span><span class="oj-salary-label">Salary Rating</span>: ${num(r.salary)}</span>
    </div>`;
}

// Opportunity timeline box: the job's dates, newest kind on top.
function timelineHtml(job) {
    const id = job.id, boxId = `timeline-${id}`;
    const day = iso => esc((iso || '').slice(0, 10));
    const item = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
    const date = iso => esc(shortDate(iso));
    const rows = [];
    if (job.offer_extended) rows.push([item('Offer Extended', date(job.offer_extended))]);
    const interviews = [];
    for (let n = 1; n <= 4; n++) {
        const at = job[`interview${n}_at`];
        if (at) { interviews.push(item(`Interview ${n}`, date(at))); continue; }
        if (n > 1 && job[`interview${n - 1}_at`]) {
            interviews.push(`<div><dt>&nbsp;</dt><dd><a class="oj-link" onclick="scheduleInterview(${id}, ${n})">Interview ${n} scheduled</a></dd></div>`);
        }
        break;
    }
    if (interviews.length) rows.push(interviews);
    const applied = [];
    if (job.resume_submitted) applied.push(item('Resume Submitted', date(job.resume_submitted)));
    if (job.resume_submitted && job.cover_letter) applied.push(item('Cover Letter Submitted', date(job.resume_submitted)));
    if (job.response_date) applied.push(item('Response to Resume', date(job.response_date)));
    if (applied.length) rows.push(applied);
    rows.push([
        item('Date Posted', job.posted_at ? date(job.posted_at) : NOT_SPECIFIED),
        item('Date Added', date(job.first_seen_at)),
        item('Closing Date', closingDays(job.closes_at) === null ? NOT_SPECIFIED : date(job.closes_at)),
    ]);
    const closeDay = closingDayIso(job.closes_at);
    const initial = { posted_at: (job.posted_at || '').slice(0, 10), closes_at: closeDay };
    const input = (key, label, value, extra = '') =>
        `<label>${label}${editedMark(job, key)} <input type="date" data-field="${key}" value="${value}" ${extra}></label>`;
    return `
        <div class="oj-box oj-timeline job-edit" id="${boxId}" ${initialAttr(initial)}>
            <div class="job-edit-head"><span></span>${boxButtons(boxId, `saveBox(${id}, '${boxId}', 'Dates saved.')`)}</div>
            <div class="details-view-box">
                ${rows.map(r => `<dl class="oj-date-row">${r.join('')}</dl>`).join('')}
            </div>
            <div class="edit-form">
                <div class="edit-grid">
                    ${input('posted_at', 'Date Posted', day(job.posted_at))}
                    ${input('closes_at', 'Closing Date', esc(closeDay), 'title="Optional: the last day to apply, when the listing gives one"')}
                    ${input('resume_submitted', 'Resume Submitted', day(job.resume_submitted))}
                    ${input('response_date', 'Response to Resume', day(job.response_date))}
                    ${[1, 2, 3, 4].map(n => input(`interview${n}_at`, `Interview ${n}`, day(job[`interview${n}_at`]))).join('')}
                    ${input('offer_extended', 'Offer Extended', day(job.offer_extended))}
                </div>
            </div>
        </div>`;
}

// "Interview 3 scheduled": ask for its date.
async function scheduleInterview(jobId, n) {
    const job = state.openJobData && state.openJobData.id === jobId ? state.openJobData : await api(`/api/jobs/${jobId}`);
    const day = await askInterviewDate(job, n);
    if (day) await saveApplicationValues(jobId, { [`interview${n}_at`]: day }, `Interview ${n} date saved.`);
}

// The listing links and buttons by the JOB DESCRIPTION title: closed, just Go to listing and Tailor resume.
function descriptionLinksHtml(job, open) {
    const apply = safeUrl(job.apply_link);
    return `<span class="oj-toggle-links">
        ${apply ? `<a class="apply" href="${apply}" target="_blank" rel="noopener noreferrer">Go to listing ↗</a>` : ''}
        ${open && apply ? `<button class="small secondary" onclick="reloadJob(${job.id}, this)" title="Read the listing page again to fill in the description and details">Reload from listing</button>` : ''}
        ${open ? `<button class="small secondary" onclick="changeListingLink(${job.id})" title="${job.apply_link
            ? 'Point Go to listing at a better page for this job, like the company’s own site'
            : 'Add the web address of this job’s listing'}">${job.apply_link ? 'Change listing link' : 'Add listing link'}</button>` : ''}
        <button class="small secondary" onclick="openTailor(${job.id})" title="Suggest resume changes for this job (within real experience)">Tailor resume</button>
    </span>`;
}

function togglesHtml(job) {
    const shown = jobToggles(job);
    const openName = state.openToggle.jobId === job.id ? state.openToggle.name : null;
    const open = shown.find(([key]) => key === openName);
    const closed = shown.filter(([key]) => key !== openName);
    return `<div class="oj-toggle-row">${closed.map(([key, label]) => `
            <div class="oj-box oj-toggle">
                <button type="button" class="toggle-head" onclick="setJobToggle(${job.id}, '${key}')"><span class="toggle-icon">▸</span>${esc(label)}</button>
                ${key === 'description' ? descriptionLinksHtml(job, false) : ''}
            </div>`).join('')}
        </div>
        ${open ? openToggleHtml(job, open[0], open[1]) : ''}`;
}

function openToggleHtml(job, key, label) {
    const id = job.id, v = k => esc(job[k] || '');
    const head = (boxId, extra, buttons) => `<div class="job-edit-head">
            <span class="oj-toggle-title"><button type="button" class="toggle-head" onclick="setJobToggle(${id}, '${key}')"><span class="toggle-icon">▾</span>${esc(label)}</button>${extra || ''}</span>
            ${buttons ? boxButtons(boxId, buttons) : ''}
        </div>`;
    if (key === 'notes') {
        const boxId = `notes-${id}`;
        return `<div class="oj-box oj-open job-edit" id="${boxId}">
            ${head(boxId, '', `saveBox(${id}, '${boxId}', 'Notes saved.')`)}
            <div class="details-view-box">${job.notes ? `<div class="oj-text">${esc(job.notes)}</div>` : '<div class="hint">No notes yet. Click Edit to add some.</div>'}</div>
            <div class="edit-form"><textarea data-field="notes" rows="6">${v('notes')}</textarea></div>
        </div>`;
    }
    if (key === 'description') {
        const boxId = `desc-${id}`;
        const has = hasDescription(job);
        return `<div class="oj-box oj-open job-edit" id="${boxId}" ${initialAttr({ description: job.description || '' })}>
            ${head(boxId, descriptionLinksHtml(job, true), has ? `saveBox(${id}, '${boxId}', 'Description saved.')` : '')}
            <div class="details-view-box">${has ? `${listingNotesHtml(job)}<div class="description oj-description">${esc(job.description)}</div>`
                                                : descriptionHtml(job)}</div>
            ${has ? `<div class="edit-form"><textarea data-field="description" class="desc-edit" rows="14">${v('description')}</textarea></div>` : ''}
        </div>`;
    }
    if (key === 'ranking') {
        return `<div class="oj-box oj-open">
            ${head('', '', '')}
            <div class="match-box" id="match-${id}"><div class="hint">Loading ranking…</div></div>
        </div>`;
    }
    if (key === 'application') {
        const boxId = `app-${id}`;
        const link = safeUrl(job.resume_link);
        const items = [
            ['Resume Submitted', esc(shortDate(job.resume_submitted) || ''), '', true],
            ['Cover Letter Included', job.cover_letter ? 'Yes' : 'No', '', true],
            ['Response to Resume', esc(shortDate(job.response_date) || '')],
            ['Resume Update Page', link ? `<a href="${link}" target="_blank" rel="noopener noreferrer">${esc(job.resume_link)}</a>` : esc(job.resume_link || ''), 'wide'],
            ['Job listing copy location', esc(job.listing_copy_location || ''), 'wide'],
            ['Callback chances', esc(job.callback_chances || ''), 'wide'],
            ['Application Notes', esc(job.application_notes || ''), 'wide'],
        ].filter(([, value, , always]) => always || value);
        return `<div class="oj-box oj-open job-edit" id="${boxId}">
            ${head(boxId, '', `saveBox(${id}, '${boxId}', 'Application details saved.')`)}
            <div class="details-view-box">${detailsList(items, '')}</div>
            <div class="edit-form">${applicationInputsHtml(job, 'e')}</div>
        </div>`;
    }
    if (key === 'interview') {
        const boxId = `int-${id}`;
        const rows = [1, 2, 3, 4].filter(n => n === 1 || job[`interview${n}_at`]).map(n => `
            <div><dt>Interview ${n}</dt><dd>${esc(shortDate(job[`interview${n}_at`]) || '')}</dd></div>
            <div class="wide-notes"><dt>Interview ${n} Notes</dt><dd>${esc(job[`interview${n}_notes`] || '')}</dd></div>`).join('');
        const inputs = [1, 2, 3, 4].map(n => `
            <label>Interview ${n} <input type="date" data-field="interview${n}_at" value="${esc((job[`interview${n}_at`] || '').slice(0, 10))}"></label>
            <label class="wide-notes">Interview ${n} Notes <textarea data-field="interview${n}_notes" rows="3">${v(`interview${n}_notes`)}</textarea></label>`).join('');
        return `<div class="oj-box oj-open job-edit" id="${boxId}">
            ${head(boxId, '', `saveBox(${id}, '${boxId}', 'Interview details saved.')`)}
            <div class="details-view-box"><dl class="oj-pairs">${rows}</dl></div>
            <div class="edit-form"><div class="oj-pairs">${inputs}</div></div>
        </div>`;
    }
    // offer
    const boxId = `offer-${id}`;
    return `<div class="oj-box oj-open job-edit" id="${boxId}">
        ${head(boxId, '', `saveBox(${id}, '${boxId}', 'Offer details saved.')`)}
        <div class="details-view-box"><dl class="oj-pairs">
            <div><dt>Offer Status</dt><dd>${esc(OFFER_STATUS_LABELS[job.offer_status] || '')}</dd></div>
            <div class="wide-notes"><dt>Offer Notes</dt><dd>${esc(job.offer_notes || '')}</dd></div>
        </dl></div>
        <div class="edit-form"><div class="oj-pairs">
            <label>Offer Status ${offerStatusSelect(`e-offer_status-${id}`, job.offer_status).replace('<select ', '<select data-field="offer_status" ')}</label>
            <label class="wide-notes">Offer Notes <textarea data-field="offer_notes" rows="3">${v('offer_notes')}</textarea></label>
        </div></div>
    </div>`;
}

// --- job descriptions -------------------------------------------------------------------------
// A job with no description gets one Reload from listing automatically when opened; if the listing
// can't be read (LinkedIn, Indeed... refuse), she pastes the text into the box instead.

const MIN_DESCRIPTION = 200;  // same as the server: shorter counts as no description
state.autoReloaded = new Set();

function hasDescription(job) {
    // The list's copy of a job has no description, only whether it has one.
    if (!('description' in job)) return !!job.has_description;
    return (job.description || '').trim().length >= MIN_DESCRIPTION;
}

function descriptionHtml(job) {
    if (hasDescription(job)) return `${listingNotesHtml(job)}<div class="description">${esc(job.description)}</div>`;
    return `${listingNotesHtml(job)}
        <div class="desc-missing" id="descbox-${job.id}">
            <div class="desc-status" id="descstatus-${job.id}">${job.apply_link
                ? 'No description yet.' : 'No description yet, and there is no listing link to read it from.'}</div>
            <label>Paste the job description from the listing
                <textarea id="descpaste-${job.id}" rows="8"
                    placeholder="On the listing page press Ctrl+A, then Ctrl+C, and paste here (Ctrl+V)">${esc(job.description || '')}</textarea>
            </label>
            <button class="small" onclick="saveDescription(${job.id}, this)">Save description</button>
        </div>`;
}

// --- changing the listing link (KAN-43) -------------------------------------------------------
// Red notes above the description (kept apart from it, so ranking, Tailor and Reload never read
// them): the link it replaced, and that the description is from a different site than the link,
// until the description is replaced from the new link (Reload from listing) or pasted from it.

state.pasteOpenFor = null;  // job whose "paste the new description" box starts open

function listingNotesHtml(job) {
    const notes = [];
    if (job.previous_link && job.link_changed_at) {
        const prev = safeUrl(job.previous_link);
        notes.push(`<div>Listing location updated on ${esc(shortDate(job.link_changed_at))}. Previous listing location was
            ${prev ? `<a href="${prev}" target="_blank" rel="noopener noreferrer">${esc(job.previous_link)}</a>` : esc(job.previous_link)}</div>`);
    }
    if (job.description_mismatch) {
        notes.push(`<div>The ‘Go to Listing’ and Job Description text are from two different websites.</div>
            <details class="listing-paste" ${state.pasteOpenFor === job.id ? 'open' : ''}>
                <summary>Use the new listing’s description</summary>
                <div class="hint">Reload from listing replaces this description with the new listing’s, when the site
                    can be read. Or open the listing, copy its description and paste it here.</div>
                <textarea id="linkpaste-${job.id}" rows="6"
                    placeholder="On the listing page press Ctrl+A, then Ctrl+C, and paste here (Ctrl+V)"></textarea>
                <button class="small" onclick="saveListingDescription(${job.id}, this)">Save description</button>
            </details>`);
    }
    return notes.length ? `<div class="listing-notes">${notes.join('')}</div>` : '';
}

async function saveListingDescription(jobId, button) {
    const text = document.getElementById(`linkpaste-${jobId}`).value;
    if (text.trim().length < MIN_DESCRIPTION) {
        showMessage('That looks too short to be the whole description. Copy the full listing text and paste it in.', true);
        return;
    }
    button.disabled = true;
    try {
        const job = await api(`/api/jobs/${jobId}`, { method: 'PATCH', body: { description: text, description_from_listing: true } });
        state.pasteOpenFor = null;
        await refreshAfterDescription(jobId, `Description replaced with the new listing’s for “${job.title}”.`);
    } catch (e) {
        showMessage(e.message, true);
        button.disabled = false;
    }
}

// The window for a new link. Resolves to {url, replace} or null when she cancels.
function askListingLink(job) {
    const modal = modalBox('linkModal');
    const adding = !job.apply_link;
    const askDescription = !adding && hasDescription(job);
    const title = adding ? 'Add listing link' : 'Change listing link';
    const head = `<div class="rank-modal-head"><h3>${title}</h3></div>
        <div class="rank-modal-job">${esc(job.title || '')}${job.company ? ' · ' + esc(job.company) : ''}</div>`;
    return new Promise(resolve => {
        const onKey = e => { if (e.key === 'Escape') done(null); };
        const done = value => { modal.classList.add('hidden'); document.removeEventListener('keydown', onKey); resolve(value); };
        document.addEventListener('keydown', onKey);
        modal.onclick = e => { if (e.target === modal) done(null); };
        const askUrl = value => {
            modal.innerHTML = `<div class="rank-modal-box link-box" role="dialog" aria-label="${title}">
                ${head}
                ${adding ? '' : `<div class="hint">Now: ${esc(job.apply_link)}</div>`}
                <label>New listing link
                    <input id="newLinkUrl" type="url" maxlength="2000" placeholder="https://" value="${esc(value || '')}">
                </label>
                <div class="link-buttons">
                    <button type="button" class="small" id="newLinkSave">Save</button>
                    <button type="button" class="small secondary" id="newLinkCancel">Cancel</button>
                </div>
            </div>`;
            const input = modal.querySelector('#newLinkUrl');
            const save = () => {
                const url = input.value.trim();
                if (!/^(https?:\/\/)?[^\s\/]+\.[^\s\/]+/i.test(url)) {
                    input.focus();
                    return showMessage('Paste the full web address of the listing (https://...).', true);
                }
                if (url === job.apply_link) return showMessage('That’s already this job’s listing link.', true);
                if (askDescription) askReplace(url); else done({ url, replace: false });
            };
            modal.querySelector('#newLinkSave').onclick = save;
            input.onkeydown = e => { if (e.key === 'Enter') save(); };
            modal.querySelector('#newLinkCancel').onclick = () => done(null);
            input.focus();
        };
        const askReplace = url => {
            modal.innerHTML = `<div class="rank-modal-box link-box" role="dialog" aria-label="Change the job description?">
                ${head}
                <h4>Would you like to change the Job Description?</h4>
                <div class="hint"><b>Yes</b> reads the new listing for its description (and any details this job is
                    missing). <b>No</b> keeps the description you have, with a note that it’s from a different website.</div>
                <div class="link-buttons">
                    <button type="button" class="small" id="replaceYes">Yes</button>
                    <button type="button" class="small" id="replaceNo">No</button>
                    <button type="button" class="small secondary" id="replaceBack">Back</button>
                </div>
            </div>`;
            modal.querySelector('#replaceYes').onclick = () => done({ url, replace: true });
            modal.querySelector('#replaceNo').onclick = () => done({ url, replace: false });
            modal.querySelector('#replaceBack').onclick = () => askUrl(url);
            modal.querySelector('#replaceYes').focus();
        };
        modal.classList.remove('hidden');
        askUrl('');
    });
}

async function changeListingLink(jobId) {
    let job;
    try { job = await api(`/api/jobs/${jobId}`); } catch (e) { return showMessage(e.message, true); }
    const choice = await askListingLink(job);
    if (!choice) return;
    const reading = choice.replace || !job.apply_link;
    showMessage(reading ? 'Saving the link and reading the new listing…' : 'Saving the link…');
    try {
        const r = await api(`/api/jobs/${jobId}/link`, { method: 'POST', body: { url: choice.url, replace_description: choice.replace } });
        const failed = choice.replace && r.job.description_mismatch;
        state.pasteOpenFor = failed ? jobId : null;
        await loadJobs();
        if (document.getElementById(`detail-${jobId}`)) await openJob(jobId, false);
        const names = { location: 'location', is_remote: 'work style', employment_type: 'job type', posted_at: 'date posted',
                        closes_at: 'closing date', salary_min: 'pay', salary_max: 'pay', salary_period: 'pay', salary_text: 'pay',
                        req_number: 'reference number', work_mode: 'work style', work_mode_source: 'work style' };
        const filled = [...new Set(r.changed.filter(c => c !== 'description').map(c => names[c] || c))];
        const extra = filled.length ? ` Filled in from it: ${filled.join(', ')}.` : '';
        if (!job.apply_link) {
            showMessage('Listing link added.' + (r.changed.includes('description') ? ' The description was read from it.' : '') + extra);
        } else if (failed) {
            // (read_error is the Add Job wording, which talks about a different box, so it isn't shown.)
            showMessage('Listing link changed, but the description couldn’t be read from the new listing (the site may '
                + 'block automatic reading). Paste it in the box under the red note, or leave the description as it is.', true);
            const box = document.getElementById(`linkpaste-${jobId}`);
            if (box) { box.scrollIntoView({ block: 'center' }); box.focus(); }
        } else if (choice.replace) {
            showMessage('Listing link changed and the description replaced with the new listing’s.' + extra);
        } else {
            showMessage('Listing link changed. The description was kept.');
        }
    } catch (e) {
        showMessage(e.message, true);
    }
}

async function autoFillDescription(jobId) {
    const status = document.getElementById(`descstatus-${jobId}`);
    if (status) status.textContent = 'No description yet. Reading the listing for it…';
    try {
        const r = await api(`/api/jobs/${jobId}/reload`, { method: 'POST' });
        if (hasDescription(r.job)) {
            await refreshAfterDescription(jobId, `Filled in the description for “${r.job.title}” from the listing.`);
            return;
        }
        if (status) status.textContent = "The listing didn't include a description. Paste it below.";
    } catch (e) {
        if (status) {
            status.textContent = "Couldn't get the description from the listing (the site may block automatic reading, "
                + 'or the job may be closed). Paste it below.';
            status.title = e.message;
        }
    }
}

// Redraw after a description is filled in. With the "No description" filter on, the job leaves
// the list, so it's only reopened if it's still showing.
async function refreshAfterDescription(jobId, message) {
    await loadJobs();
    if (state.openJobId === jobId && document.getElementById(`detail-${jobId}`)) await openJob(jobId, false);
    showMessage(message);
    loadSkills().catch(() => {});
}

async function saveDescription(jobId, button) {
    const text = document.getElementById(`descpaste-${jobId}`).value;
    if (text.trim().length < MIN_DESCRIPTION) {
        showMessage('That looks too short to be the whole description. Copy the full listing text and paste it in.', true);
        return;
    }
    button.disabled = true;
    try {
        const job = await api(`/api/jobs/${jobId}`, { method: 'PATCH', body: { description: text } });
        await refreshAfterDescription(jobId, `Description saved for “${job.title}”. Reload from listing won’t replace it.`);
    } catch (e) {
        showMessage(e.message, true);
        button.disabled = false;
    }
}

// Reload from listing for every listed job that has no description, a few at a time.
async function fillMissingDescriptions(button) {
    const todo = (state.listedJobs || []).filter(j => !j.has_description && j.apply_link);
    if (!todo.length) return;
    button.dataset.busy = '1';
    button.disabled = true;
    let done = 0, filled = 0;
    const failed = [];
    const worker = async () => {
        while (todo.length) {
            const job = todo.shift();
            try {
                const r = await api(`/api/jobs/${job.id}/reload`, { method: 'POST' });
                if (hasDescription(r.job)) filled++; else failed.push(job.title);
            } catch (e) {
                failed.push(job.title);
            }
            done++;
            button.textContent = `Reading listings… ${done} done, ${filled} filled in`;
        }
    };
    try {
        await Promise.all([worker(), worker(), worker()]);
        showMessage(`Filled in ${filled} description${filled === 1 ? '' : 's'}.` + (failed.length
            ? ` ${failed.length} couldn't be read from the listing; open those jobs to paste the text in.` : ''));
    } finally {
        delete button.dataset.busy;
        button.disabled = false;
        await loadJobs();
        await loadSkills();
    }
}

async function updateJob(jobId, fields) {
    try {
        await api(`/api/jobs/${jobId}`, { method: 'PATCH', body: fields });
        // A status change closes every open job and its toggles (KAN-72); the list reloads with them all closed.
        if ('status' in fields) {
            state.openJobId = null;
            state.openToggle = { jobId: null, name: null };
        }
        if ('status' in fields || 'interest_level' in fields || 'not_fit_reason' in fields || 'not_fit_notes' in fields) {
            await loadMeta();
            await loadJobs();
        } else {
            showMessage('Notes saved.');
        }
        return true;
    } catch (e) {
        showMessage(e.message, true);
        return false;
    }
}

// --- backup ------------------------------------------------------------------

async function backup() {
    const button = document.getElementById('backupBtn');
    button.disabled = true;
    button.textContent = 'Backing up...';
    try {
        const result = await api('/api/backup', { method: 'POST' });
        showMessage(`Backed up to OneDrive: ${result.path}`);
    } catch (e) {
        showMessage(e.message, true);
    } finally {
        button.disabled = false;
        button.textContent = 'Back up';
    }
}

async function refreshAll() {
    await loadMeta();
    await loadSearches();
    await loadCompanies();
    await loadJobs();
    await loadSkills();
    await loadProfile();
}

// --- ranking jobs -----------------------------------------------------------------------------------
// Rank Jobs ranks every job except Applied / Rejected / Not a fit. Qualify and Interest are read by the AI only
// when she clicks the button; everything else (salary, benefits, commute, rank numbers) is worked out
// from what's saved, so the numbers on the cards are always there.

const UNRANKED = ['applied', 'rejected', 'not_a_fit', 'accepted', 'offer_declined'];

function isRanked(job) {
    return !UNRANKED.includes(job.status);
}

// Profile boxes on the page -> the names the server stores them under.
const PROFILE_BOXES = [['pResume', 'resume'], ['pLikes', 'likes'], ['pOk', 'ok'], ['pMinimal', 'minimal'],
                       ['pInterests', 'interests'],
                       // weights: interest categories (0-100) and Rank Jobs parts (0-10)
                       ['pLikesW', 'likes_weight'], ['pOkW', 'ok_weight'], ['pMinimalW', 'minimal_weight'],
                       ['pOtherW', 'other_weight'], ['wQualify', 'weight_qualify'], ['wInterest', 'weight_interest'],
                       ['wSalary', 'weight_salary'], ['wRetirement', 'weight_retirement'], ['wPto', 'weight_pto'],
                       ['wCommute', 'weight_commute'], ['wBonus', 'weight_bonus']];

function fillProfile(p) {
    const defaults = p.weight_defaults || state.weightDefaults || {};
    state.weightDefaults = defaults;
    for (const [id, key] of PROFILE_BOXES) {
        const box = document.getElementById(id);
        box.value = p[key] || (key in defaults ? defaults[key] : '');
    }
    showTailorSource(p.tailor_resume);
}

// Which Word file Tailor resume starts from (the one last loaded with "Load resume file…").
function showTailorSource(src) {
    const el = document.getElementById('pTailorSource');
    if (!el) return;
    el.textContent = !src ? 'Tailor resume needs a Word (.docx) resume: load one here.'
        : src.from === 'upload' ? `Tailor resume uses ${src.name} (loaded ${src.at}).`
        : `Tailor resume uses ${src.name} from the profile folder.`;
}

async function loadProfile() {
    fillProfile(await api('/api/profile'));
    await loadRankStatus();
}

async function loadProfileFiles(button) {
    if (!confirm('Replace the resume, interests and weights here with the ones in the profile folder?')) return;
    button.disabled = true;
    try {
        fillProfile(await api('/api/profile/load_files', { method: 'POST' }));
        showMessage('Loaded from the profile folder. Click Rank Jobs to rank with them.');
        await loadRankStatus();
        await loadJobs();
    } catch (e) {
        showMessage(e.message, true);
    } finally {
        button.disabled = false;
    }
}

async function loadRankStatus() {
    state.rankInfo = await api('/api/ranking');
    const r = state.rankInfo;
    document.getElementById('rankStatus').textContent = !r.profile_ready
        ? 'Add the resume, then Save. Then click Rank Jobs.'
        : r.needs_ai ? `${r.needs_ai} job${r.needs_ai === 1 ? '' : 's'} not read yet for Qualify / Interest: click Rank Jobs.`
                     : `All ${r.count} jobs ranked.`;
    updateRankButton();
}

function updateRankButton() {
    const btn = document.getElementById('rankBtn');
    const r = state.rankInfo;
    if (!r || btn.dataset.busy) return;
    btn.textContent = r.profile_ready && r.needs_ai ? `Rank Jobs (${r.needs_ai} to read)` : 'Rank Jobs';
    btn.title = !r.profile_ready ? 'Add the resume first (Resume & Interests, in the sidebar)'
        : r.needs_ai ? `${state.matchingAI} reads the ${r.needs_ai} new or changed listing${r.needs_ai === 1 ? '' : 's'} against the resume and interests, then ranks every job`
        : 'Sort every job by overall rank';
}

async function rankButtonClick(button) {
    const r = state.rankInfo;
    if (!r || !r.profile_ready) {
        togglePanel('profilePanel', true);
        document.getElementById('profilePanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
        document.getElementById('pResume').focus();
        showMessage('Add the resume (and interests) in Resume & Interests, click Save, then Rank Jobs.', true);
        return;
    }
    if (r.needs_ai) await scoreJobs(button);
    document.getElementById('sortJobs').value = 'rank';
    await loadJobs();
}

async function saveProfile(button) {
    button.disabled = true;
    try {
        const body = {};
        for (const [id, key] of PROFILE_BOXES) body[key] = document.getElementById(id).value;
        await api('/api/profile', { method: 'POST', body });
        await loadRankStatus();
        await loadJobs();  // new weights re-rank right away; a new resume or lists need Rank Jobs
        showMessage(state.rankInfo && state.rankInfo.needs_ai
            ? 'Saved. Click Rank Jobs to read the listings against the new resume or interests.'
            : 'Saved. The ranks are updated with the new weights.');
    } catch (e) {
        showMessage(e.message, true);
    } finally {
        button.disabled = false;
    }
}

async function loadResumeFile(input) {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    try {
        const res = await fetch('/api/profile/resume_file', { method: 'POST', body: form });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not read the file');
        document.getElementById('pResume').value = data.text;
        showTailorSource(data.tailor_resume);
        if (data.tailor_note) showMessage(`Loaded ${file.name}. Check it, then click Save. ${data.tailor_note}`, true);
        else showMessage(`Loaded ${file.name}. Check it, then click Save.`);
    } catch (e) {
        showMessage(e.message, true);
    }
}

// Has the AI read the listings that need it, in small batches so the button can show progress.
async function scoreJobs(button) {
    button.dataset.busy = '1';
    button.disabled = true;
    let done = 0, retried = false, left = 0, lastError = '';
    try {
        while (true) {
            button.textContent = `Reading listings… ${done} done`;
            const r = await api('/api/ranking/score', { method: 'POST' });
            done += r.read;
            left = r.remaining;
            if (r.errors.length) lastError = r.errors[0];
            if (!left) break;
            if (!r.read) {
                // Nothing went through this round (usually a dropped connection): try once more.
                if (retried) break;
                retried = true;
            }
        }
        const msg = `Read ${done} listing${done === 1 ? '' : 's'} and ranked every job.`;
        if (left) {
            showMessage(`${msg} ${left} couldn't be read this time; click Rank Jobs again to retry.`
                + (lastError ? ` (${lastError})` : ''), true);
        } else {
            showMessage(msg);
        }
    } catch (e) {
        showMessage(e.message, true);
    } finally {
        delete button.dataset.busy;
        button.disabled = false;
        await loadRankStatus();
    }
}

// Qualification Insights / Interest Insights (KAN-57): opened from the Qualify / Interest label on a job card
// or the links in an opened job's Ranking. Every qualification in the listing with how well the resume meets it,
// or every job summary point with which interest list it falls under.
const INSIGHTS_TITLES = { qualify: 'Qualification Insights', interest: 'Interest Insights' };
const QUAL_MATCH_LABELS = { full: 'Full match', partial: 'Partial Match', none: 'No match' };
const POINT_LEVEL_LABELS = { likes: 'Work you like', ok: 'Fine in small doses (not the main job)',
                             minimal: 'Keep to a minimum', none: 'No Interest Level Found' };
// Rows listed least-wanted first, as in her mockup (KAN-61).
const INSIGHT_ORDER = { level: ['none', 'minimal', 'ok', 'likes'], match: ['none', 'partial', 'full'] };

// Both Insights windows (Interest: KAN-57/61; Qualification: KAN-67, laid out the same way): the lines grouped
// by level or match, least-wanted first. Each group has its name in a gray bar across the top and, on the left,
// its share of the listing's lines. A qualification requiring a degree with no "or equivalent experience" (KAN-64)
// counts as No match, whatever the AI thought, and heads the No match group in bold.
const POINT_GROUP_LABELS = { none: 'No Interest Level Found', minimal: 'Keep to a minimum',
                             ok: 'Fine in small doses', likes: 'Work you like' };

function insightsGroups(heading, items, key = 'level', jobId = null) {
    const labels = key === 'match' ? QUAL_MATCH_LABELS : POINT_GROUP_LABELS;
    const stressed = item => key === 'match' && !!item.degree;
    items = items.map(item => stressed(item) ? { ...item, match: 'none' } : item);
    const total = items.length;
    const groups = INSIGHT_ORDER[key].concat(items.map(p => p[key]).filter(v => !INSIGHT_ORDER[key].includes(v)))
        .filter((v, i, all) => all.indexOf(v) === i)
        .map(value => [value, items.filter(p => p[key] === value)
            .map((p, i) => [p, i]).sort((a, b) => (stressed(b[0]) - stressed(a[0])) || a[1] - b[1]).map(([p]) => p)])
        .filter(([, list]) => list.length);
    return `<div class="insight-box">${heading ? `<h4>${heading}</h4>` : ''}${groups.map(([value, list]) => `
        <table class="insight-group ${esc(key)}-${esc(value)}">
            <thead><tr><th colspan="2">${esc(labels[value] || value)}</th></tr></thead>
            <tbody>${list.map((p, i) => `<tr${stressed(p) ? ' class="degree-required"' : ''}>${i === 0
                ? `<td class="insight-pct" rowspan="${list.length}">${Math.round(100 * list.length / total)}%</td>` : ''}
                <td class="insight-text">${key === 'level' && value === 'none' && jobId !== null
                    ? `<button type="button" class="interest-plus" title="Add to your interests" data-text="${esc(p.text)}"
                        onclick="addInterestPoint(${jobId}, this.dataset.text)">+</button>` : ''}${esc(p.text)}</td></tr>`).join('')}</tbody></table>`).join('')}</div>`;
}

// KAN-68: "+" on a No Interest Level Found point asks which level it is for her. Save adds it to that list in
// Resume & Interests and moves it to that group here. Jobs already read keep their reads: the new line counts
// for jobs read from now on.
const INTEREST_CHOICES = [['likes', 'Work you like'], ['ok', 'Fine in small doses'], ['minimal', 'Keep to a minimum']];

function askInterestLevel(text) {
    const modal = modalBox('interestLevelModal');
    return new Promise(resolve => {
        const onKey = e => { if (e.key === 'Escape') done(null); };
        const done = value => { modal.classList.add('hidden'); document.removeEventListener('keydown', onKey); resolve(value); };
        document.addEventListener('keydown', onKey);
        modal.onclick = e => { if (e.target === modal) done(null); };
        modal.innerHTML = `<div class="rank-modal-box link-box" role="dialog" aria-label="Add to your interests">
            <div class="rank-modal-head"><h3>Add to your interests</h3></div>
            <p class="interest-level-text">${esc(text)}</p>
            <div class="hint">How do you feel about this work? It's added to that list in Resume &amp; Interests.</div>
            <div class="interest-level-choices">${INTEREST_CHOICES.map(([v, l]) =>
                `<label><input type="radio" name="interestLevel" value="${v}"> ${esc(l)}</label>`).join('')}</div>
            <div class="link-buttons">
                <button type="button" class="small interest-save" disabled>Save</button>
                <button type="button" class="small secondary interest-cancel">Cancel</button>
            </div>
        </div>`;
        const save = modal.querySelector('.interest-save');
        modal.querySelectorAll('input[name=interestLevel]').forEach(r => { r.onchange = () => { save.disabled = false; }; });
        save.onclick = () => done(modal.querySelector('input[name=interestLevel]:checked').value);
        modal.querySelector('.interest-cancel').onclick = () => done(null);
        modal.classList.remove('hidden');
    });
}

async function addInterestPoint(jobId, text) {
    const level = await askInterestLevel(text);
    if (!level) return;
    try {
        await api(`/api/jobs/${jobId}/interest`, { method: 'POST', body: { text, level } });
    } catch (e) {
        showMessage(e.message, true);
        return;
    }
    const box = (PROFILE_BOXES.find(([, key]) => key === level) || [])[0];
    if (box && document.getElementById(box)) document.getElementById(box).value = (await api('/api/profile'))[level] || '';
    await showRankSummary(null, jobId, 'interest');
    showMessage(`Added to ${INTEREST_CHOICES.find(([v]) => v === level)[1]}.`);
}

// A job read before the Insights came in has no list yet: offer to read it now (only on her click).
function insightsReadNow(jobId, kind, what) {
    return `<div class="insight-box"><p>This job was ranked before ${what} were saved for each job.</p>
        <button type="button" onclick="readInsightsNow(this, ${jobId}, '${kind}')">Read this listing now</button>
        <p class="hint">Uses one AI read. Rank Jobs also reads every job like this.</p></div>`;
}

async function readInsightsNow(button, jobId, kind) {
    button.disabled = true;
    button.textContent = 'Reading the listing…';
    try {
        await api(`/api/jobs/${jobId}/match/read`, { method: 'POST' });
        await showRankSummary(null, jobId, kind);
        loadRankStatus();
    } catch (e) {
        button.disabled = false;
        button.textContent = 'Read this listing now';
        button.insertAdjacentHTML('afterend', `<p class="error-text">${esc(e.message)}</p>`);
    }
}

async function showRankSummary(event, jobId, kind) {
    if (event) event.stopPropagation();
    const m = await api(`/api/jobs/${jobId}/match`);
    if (!m) return;
    const job = (state.listedJobs || []).find(j => j.id === jobId) || {};
    const part = m.parts[kind];
    let body = `<p class="rank-line"><b>${part.rank ? `Rank ${part.rank} of ${part.of}` : 'Not ranked yet'}</b>`
        + (part.score !== null ? ` · score ${Math.round(part.score)}/100` : '') + (part.source === 'yours' ? ' (your score)' : '') + '</p>';
    if (kind === 'qualify') {
        const quals = m.qualifications || [];
        if (m.needs_ai && m.interest_points === null) body += insightsReadNow(jobId, kind, 'all the qualifications');
        body += quals.length
            ? insightsGroups('', quals, 'match')
            : '<p class="hint">No qualifications read for this job yet.</p>';
    } else {
        const points = m.interest_points;
        if (m.work_mix && !(points && points.length)) {  // only until the points are read
            const labels = { likes: 'Work you like', ok: 'Fine in small doses', minimal: 'Keep to a minimum',
                             other: 'No Interest Level Found' };
            body += '<div class="insight-box"><h4 class="mix-title">Mix of work</h4>' + Object.entries(labels)
                .map(([k, l]) => { const pct = Math.round(m.work_mix[k] || 0);
                    return `<div class="mix-row"><span>${l}</span><span class="mix-bar"><span class="mix-${k}" style="width:${pct}%"></span></span><span>${pct}%</span></div>`; })
                .join('') + '</div>';
        }
        body += points === null || points === undefined
            ? insightsReadNow(jobId, kind, 'the job summary points')
            : points.length ? insightsGroups('Responsibilities', points, 'level', jobId)
                            : '<p class="hint">The listing has no job summary points to sort.</p>';
    }
    const title = INSIGHTS_TITLES[kind];
    let modal = document.getElementById('rankModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'rankModal';
        modal.className = 'rank-modal hidden';
        modal.onclick = e => { if (e.target === modal) closeRankSummary(); };
        document.body.appendChild(modal);
    }
    modal.innerHTML = `<div class="rank-modal-box insights-modal" role="dialog" aria-label="${title}">
        <div class="rank-modal-head"><h3>${title}</h3><button class="small secondary" onclick="closeRankSummary()">Close</button></div>
        <div class="rank-modal-job">${esc(job.title || '')}${job.company ? ' · ' + esc(job.company) : ''}</div>${body}</div>`;
    modal.classList.remove('hidden');
}

function closeRankSummary() {
    const modal = document.getElementById('rankModal');
    if (modal) modal.classList.add('hidden');
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeRankSummary(); });

// The breakdown inside an opened job.
async function loadMatch(jobId) {
    const box = document.getElementById(`match-${jobId}`);
    if (!box) return;
    const m = await api(`/api/jobs/${jobId}/match`);
    if (!m) { box.innerHTML = ''; return; }
    const shown = (name, p) => p.score === null ? '–'
        : ['qualify', 'interest'].includes(name) ? `${Math.round(p.score)}/100${p.rank ? ` (rank ${p.rank} of ${p.of})` : ''}`
        : name === 'salary' ? `${p.score} of 5` : name === 'commute' ? `${p.score} of 4` : `${p.score} of 4`;
    const rows = m.weights_order.map(name => {
        const p = m.parts[name];
        const editable = ['qualify', 'interest'].includes(name);
        return `<tr class="${p.source}">
            <th>${esc(p.label)} <span class="weight">×${p.weight}</span></th>
            <td class="num">${editable ? `<input type="number" min="0" max="100" id="mo-${name}-${jobId}"
                value="${p.source === 'yours' ? Math.round(p.score) : ''}" placeholder="${p.score === null ? '–' : Math.round(p.score)}"
                title="Type your own score (0-100) to replace this one">` : ''}</td>
            <td class="val">${shown(name, p)}</td>
            <td class="why">${editable && p.score !== null && p.source !== 'yours'
                ? `<a class="small-link" onclick="showRankSummary(event, ${jobId}, '${name}')">${INSIGHTS_TITLES[name]}</a>`
                : esc(p.reason || '')}${p.source === 'yours'
                ? ` · <a class="small-link" onclick="showRankSummary(event, ${jobId}, '${name}')">${INSIGHTS_TITLES[name]}</a>`
                  + ` · <a class="small-link" onclick="clearMatchScore(${jobId}, '${name}')">use the AI's score</a>` : ''}</td>
        </tr>`;
    }).join('');
    box.innerHTML = `
        <div class="match-head">
            <span class="rank-overall">Overall rank ${m.overall_rank} of ${m.count}</span>
            <span class="hint">overall score ${m.overall}/100</span>
            ${m.needs_ai ? '<span class="hint">· resume, interests or listing changed: click Rank Jobs</span>' : ''}
        </div>
        <table class="match-table">${rows}</table>
        <button class="small" onclick="saveMatchScores(${jobId})">Save my Qualify / Interest scores</button>
        <span class="hint">Blank boxes use the AI's score. Retirement, PTO, bonus and commute come from the Benefits panel.</span>`;
}

async function saveMatchScores(jobId) {
    const body = {};
    for (const name of ['qualify', 'interest']) body[name] = document.getElementById(`mo-${name}-${jobId}`).value;
    try {
        await api(`/api/jobs/${jobId}/match`, { method: 'PATCH', body });
        await loadMatch(jobId);
        await loadJobs();
        showMessage('Scores saved.');
    } catch (e) {
        showMessage(e.message, true);
    }
}

async function clearMatchScore(jobId, name) {
    await api(`/api/jobs/${jobId}/match`, { method: 'PATCH', body: { [name]: '' } });
    await loadMatch(jobId);
    await loadJobs();
}

// --- skills & certifications ---------------------------------------------------------
// ChatGPT reads each listing once for the certifications and tools it asks for; this shows
// how often each comes up across every saved job, so she can see what training pays off.

async function loadSkills() {
    state.skillsSummary = await api('/api/skills');
    renderSkills();
}

function renderSkills() {
    const s = state.skillsSummary;
    if (!s) return;
    const btn = document.getElementById('skillsAnalyzeBtn');
    if (!btn.dataset.busy) {
        btn.disabled = s.unread === 0;
        btn.textContent = s.unread ? `Analyze ${s.unread} listing${s.unread === 1 ? '' : 's'}` : 'All listings analyzed';
    }
    const noText = s.no_description
        ? ` ${s.no_description} job${s.no_description === 1 ? ' has' : 's have'} no description yet (Reload from listing can fill it in).` : '';
    document.getElementById('skillsStatus').textContent = s.read
        ? `Based on ${s.read} of ${s.total_jobs} jobs.${noText}`
        : `No listings analyzed yet.${noText}`;
    document.getElementById('skillsTables').innerHTML =
        skillTable('Tools & software', s.tools, 'tools') + skillTable('Certifications', s.certs, 'certs');
}

function skillTable(title, items, id) {
    if (!items.length) return state.skillsSummary.read ? `<h3 class="skills-heading">${title}</h3><p class="hint">None found.</p>` : '';
    const showAll = state.skillsShowAll && state.skillsShowAll[id];
    const shown = showAll ? items : items.slice(0, 12);
    const rows = shown.map(g => {
        const split = ['required', 'preferred', 'mentioned'].filter(n => g[n]).map(n => `${g[n]} ${n}`).join(' · ');
        const active = state.skill && state.skill.key === g.key;
        return `<li class="skill-row ${active ? 'active' : ''}" title="${esc(split)} — click to see these jobs"
                    data-key="${esc(g.key)}" data-name="${esc(g.name)}" onclick="filterBySkill(this.dataset.key, this.dataset.name)">
            <span class="skill-name">${esc(g.name)}</span>
            <span class="skill-bar"><span style="width:${Math.max(2, g.pct)}%"></span></span>
            <span class="skill-pct">${g.pct}%</span>
            <span class="skill-split">${g.jobs} job${g.jobs === 1 ? '' : 's'}${g.required ? ` · ${g.required} req` : ''}${g.preferred ? ` · ${g.preferred} pref` : ''}</span>
        </li>`;
    }).join('');
    const more = items.length > 12
        ? `<a class="small-link" onclick="toggleSkillsAll('${id}')">${showAll ? 'Show fewer' : `Show all ${items.length}`}</a>` : '';
    return `<h3 class="skills-heading">${title}</h3><ul class="skill-list">${rows}</ul>${more}`;
}

function toggleSkillsAll(id) {
    state.skillsShowAll = { ...(state.skillsShowAll || {}), [id]: !(state.skillsShowAll || {})[id] };
    renderSkills();
}

function filterBySkill(key, name) {
    state.skill = state.skill && state.skill.key === key ? null : { key, name };
    state.searchId = null;
    state.companyId = null;
    if (state.skill) {
        // Show every job that asks for it, Not a fit included (the counts include them).
        state.status = '';
        document.getElementById('hideNotFit').checked = false;
    }
    renderSkills();
    loadSearches();
    loadCompanies();
    loadMeta().then(loadJobs).then(scrollToResults);
}

// Reads listings in small batches so the button can show progress.
async function analyzeSkills(button) {
    button.dataset.busy = '1';
    button.disabled = true;
    let read = 0;
    try {
        while (true) {
            button.textContent = `Reading listings… ${read} done`;
            const r = await api('/api/skills/analyze', { method: 'POST', body: { limit: 8 } });
            read += r.read;
            state.skillsSummary = r.summary;
            renderSkills();
            if (r.errors.length) showMessage(`Some listings couldn't be read (they'll be tried again): ${r.errors[0]}`, true);
            if (!r.remaining || !r.read) break;
        }
        showMessage(`Analyzed ${read} listing${read === 1 ? '' : 's'}.`);
    } catch (e) {
        showMessage(e.message, true);
    } finally {
        delete button.dataset.busy;
        renderSkills();
    }
}

restorePanels();
// The header stays at the top; the sidebar and results tools stick just below it, so they need its height
// (it changes if the window is narrow enough for the header to wrap).
function trackHeaderHeight() {
    const header = document.querySelector('header');
    const set = () => document.documentElement.style.setProperty('--header-h', header.offsetHeight + 'px');
    set();
    if (window.ResizeObserver) new ResizeObserver(set).observe(header);
}
trackHeaderHeight();
refreshAll().catch(e => showMessage(e.message, true));


async function saveJobCompany(event, jobId) {
    event.stopPropagation();
    const button = event.currentTarget;
    button.disabled = true;
    try {
        const company = await api(`/api/jobs/${jobId}/save_company`, { method: 'POST' });
        const how = company.ats === 'search'
            ? 'It will be checked through JSearch (about 1 request per check). If you find its careers page, click Edit and paste the link to check it directly for free.'
            : `It will be checked directly on its ${state.atsLabels[company.ats] || company.ats} careers site (free).`;
        showMessage(`Added ${company.name} to your companies. ${how}`);
        await refreshAll();
    } catch (e) {
        showMessage(e.message, true);
        button.disabled = false;
    }
}

// --- job details she can add or correct ---------------------------------------------

// Listing details (filled in from the site, editable) and her own application fields.
// Listing fields are sent only when changed, so ones she hasn't touched keep updating from the site.
const LISTING_FIELDS = ['title', 'company', 'req_number', 'pay', 'work_mode', 'location', 'posted_at', 'closes_at', 'description'];

function setEditing(elementId, editing) {
    document.getElementById(elementId).classList.toggle('editing', editing);
}

// Re-read one job's listing page (fills a missing description; edited fields stay as she set them).
async function reloadJob(jobId, button) {
    button.disabled = true;
    button.textContent = 'Reloading…';
    try {
        const r = await api(`/api/jobs/${jobId}/reload`, { method: 'POST' });
        await loadJobs();
        await openJob(jobId, false);
        const names = { description: 'description', location: 'location', is_remote: 'work style', employment_type: 'job type',
                        posted_at: 'date posted', closes_at: 'closing date', salary_min: 'pay', salary_max: 'pay',
                        salary_period: 'pay', salary_text: 'pay', req_number: 'reference number',
                        work_mode: 'work style', work_mode_source: 'work style' };
        const changed = [...new Set(r.changed.map(c => names[c] || c))];
        const ai = (r.filled_by_chatgpt || []).filter(f => changed.includes(f));
        showMessage(changed.length
            ? `Updated from the listing: ${changed.join(', ')}.` + (ai.length ? ` (${state.aiName} read ${ai.join(', ')} from the description.)` : '')
            : 'The listing has nothing new for this job.');
    } catch (e) {
        showMessage(e.message, true);
        button.disabled = false;
        button.textContent = 'Reload from listing';
    }
}

// Add or update jobs from her Job Hunt spreadsheet.
async function importSpreadsheet(input) {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    showMessage(`Importing ${file.name}…`);
    try {
        const response = await fetch('/api/jobs/import/spreadsheet', { method: 'POST', body: form });
        const r = await response.json();
        if (!response.ok) throw new Error(r.error || 'Import failed');
        state.status = ''; state.searchId = null; state.companyId = null;
        await refreshAll();
        showMessage(`Imported ${r.rows} jobs from ${file.name}: ${r.added} added, ${r.updated} already in the app and updated.`);
        scrollToResults();
    } catch (e) {
        showMessage(e.message, true);
    }
}

// --- add a job from its listing link ----------------------------------------------

const addJobState = { job: null };

function toggleAddJob(show) {
    const panel = document.getElementById('addJobPanel');
    const open = show === undefined ? panel.classList.contains('hidden') : show;
    panel.classList.toggle('hidden', !open);
    document.getElementById('addJobToggle').classList.toggle('hidden', open);
    if (open) {
        document.getElementById('ajUrl').focus();
    } else {
        ['ajUrl', 'ajText'].forEach(id => document.getElementById(id).value = '');
        document.getElementById('ajTextWrap').classList.add('hidden');
        document.getElementById('ajPreview').classList.add('hidden');
        addJobState.job = null;
    }
}

async function previewJob(button) {
    const url = document.getElementById('ajUrl').value.trim();
    const text = document.getElementById('ajText').value.trim();
    if (!url && !text) return showMessage('Paste the link to the job listing.', true);
    button.disabled = true;
    button.textContent = 'Reading…';
    // Clear the last preview, so a listing that fails to load never shows the previous job's details.
    addJobState.job = null;
    addJobState.dups = null;
    const previous = document.getElementById('ajPreview');
    previous.innerHTML = '';
    previous.classList.add('hidden');
    document.getElementById('message').classList.add('hidden');
    try {
        const r = await api('/api/jobs/import/preview', { method: 'POST', body: { url, text } });
        addJobState.job = r.job;
        addJobState.dups = r.duplicates || { blocking: [], rejected: [] };
        const p = r.preview;
        const blocked = addJobState.dups.blocking.length > 0, relisted = !blocked && addJobState.dups.rejected.length > 0;
        const facts = [
            p.work_mode ? (WORK_MODE_LABELS[p.work_mode] || p.work_mode) : 'Work style not stated',
            p.employment_type, p.salary_text, p.req_number ? `Req ${p.req_number}` : '',
            p.posted_at ? `Posted ${shortDate(p.posted_at)}` : '', `${p.description_chars.toLocaleString()} characters of description`,
        ].filter(Boolean).join(' · ');
        const box = document.getElementById('ajPreview');
        box.innerHTML = `
            ${duplicateNote(addJobState.dups)}
            <h3>Check the details, then save</h3>
            <label>Job title <input id="ajTitle" value="${esc(p.title || '')}"></label>
            <div class="row">
                <label>Company <input id="ajCompany" value="${esc(p.company || '')}"></label>
                <label>Location <input id="ajLocation" value="${esc(p.location || '')}" placeholder="e.g. Columbus, OH"></label>
            </div>
            <div class="hint">${esc(facts)}${p.publisher ? ` · from ${esc(p.publisher)}` : ''}</div>
            <label>Where did you find this job? (optional)
                <input id="ajFound" maxlength="50" placeholder="e.g. LinkedIn alert, Indeed, friend's referral">
            </label>
            <div class="aj-interest">
                <span>Interest level (optional):</span>
                ${Object.entries(INTEREST_LABELS).map(([key, label]) =>
                    `<label class="check"><input type="radio" name="ajInterest" value="${key}"> ${label}</label>`).join('')}
                <label class="check"><input type="radio" name="ajInterest" value="" checked> Skip</label>
            </div>
            <div class="buttons"><button onclick="saveImportedJob(this)" ${blocked ? 'disabled title="Already in your list"' : ''}>${
                relisted ? 'Save as a new job' : 'Save job'}</button></div>
            <div class="hint">${blocked ? 'Not saved: it is already in your list.' : "It's saved as <strong>New</strong>."}</div>`;
        box.classList.remove('hidden');
    } catch (e) {
        showMessage(e.message, true);
        if (/paste/i.test(e.message)) document.getElementById('ajTextWrap').classList.remove('hidden');
    } finally {
        button.disabled = false;
        button.textContent = 'Read listing';
    }
}

async function saveImportedJob(button) {
    if (!addJobState.job) return;
    const dups = addJobState.dups || { blocking: [], rejected: [] };
    // A copy of a job she was rejected for: ask before saving it again.
    let relist = false;
    if (!dups.blocking.length && dups.rejected.length) {
        if (!confirm(relistQuestion(dups.rejected[0]))) return;
        relist = true;
    }
    button.disabled = true;
    const body = { job: addJobState.job, save_relisted: relist, edits: {
        title: document.getElementById('ajTitle').value, company: document.getElementById('ajCompany').value,
        location: document.getElementById('ajLocation').value },
        found_where: document.getElementById('ajFound').value,
        interest_level: (document.querySelector('input[name="ajInterest"]:checked') || {}).value || null };
    try {
        let r;
        try {
            r = await api('/api/jobs/import/save', { method: 'POST', body });
        } catch (e) {
            // Her edits to the title/company/location can make it match a job only at save time.
            if (e.status === 409 && e.data && e.data.needs_confirm && confirm(relistQuestion(e.data.rejected[0]))) {
                r = await api('/api/jobs/import/save', { method: 'POST', body: { ...body, save_relisted: true } });
            } else if (e.status === 409 && e.data && e.data.duplicate) {
                addJobState.dups = { blocking: [e.data.duplicate], rejected: [] };
                document.getElementById('ajPreview').insertAdjacentHTML('afterbegin', duplicateNote(addJobState.dups));
                throw e;
            } else {
                throw e;
            }
        }
        toggleAddJob(false);
        await showExistingJob(r.id);
        showMessage(r.relisted ? 'Saved as a new job; the rejected one is unchanged.' : 'Job added.');
    } catch (e) {
        showMessage(e.message, true);
        button.disabled = !!(addJobState.dups && addJobState.dups.blocking.length);
    }
}

function relistQuestion(old) {
    const when = old.response_date || old.applied_at || old.first_seen_at;
    return `You were rejected for “${old.title}” at ${old.company || 'this company'}`
        + (when ? ` (${shortDate(when)})` : '') + '.\n\nCompanies sometimes relist a job, and you can apply again. '
        + 'Save this as a new job? The rejected one stays as it is.';
}

// The warning at the top of the add-job preview when the job is already saved.
function duplicateNote(dups) {
    const line = d => `“${esc(d.title)}” at ${esc(d.company || 'the same company')}`
        + ` <span class="badge status-badge ${esc(d.status)}">${esc(STATUS_LABELS[d.status] || d.status)}</span>`
        + ` <a class="small-link" onclick="showExistingJob(${d.id})">Show it</a>`;
    if (dups.blocking.length) {
        return `<div class="dup-note block"><b>Already in your list</b>, so it won't be saved again:
            ${dups.blocking.map(line).join('<br>')}</div>`;
    }
    if (dups.rejected.length) {
        return `<div class="dup-note relist"><b>You were rejected for this job before:</b> ${dups.rejected.map(line).join('<br>')}
            <br>Companies sometimes relist a job. You can still save it as a new job (you'll be asked to confirm).</div>`;
    }
    return '';
}

// Show one job in the list: clear filters that could hide it, then open it.
async function showExistingJob(jobId) {
    state.status = ''; state.searchId = null; state.companyId = null; state.skill = null;
    document.getElementById('textFilter').value = '';
    document.getElementById('missingInfoFilter').checked = false;
    const job = await api(`/api/jobs/${jobId}`);
    if (['rejected', 'not_a_fit'].includes(job.status)) document.getElementById('hideNotFit').checked = false;
    await refreshAll();
    if (document.getElementById(`job-${jobId}`)) {
        await openJob(jobId, true);
        document.getElementById(`job-${jobId}`).scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
}

// --- benefits ------------------------------------------------------------------

const SCORE_KEYS = ['retirement', 'pto', 'commute', 'bonus'];
const SCORE_SHORT = { retirement: 'Ret', pto: 'PTO', commute: 'Commute', bonus: 'Bonus' };

function fmtScore(v) {
    return v === null || v === undefined ? '' : String(+v);
}

// "Ret 4 · PTO 2 · Commute 1 · Bonus 3" under a company name; nothing if no scores yet.
// "Ret 4 · PTO 1 · Commute 1 · Bonus 2"; unrated scores show as "–" so it's clear they haven't been set.
function scoreLine(b) {
    b = b || {};
    const parts = SCORE_KEYS.map(k => {
        const v = b[`${k}_score`];
        return `${SCORE_SHORT[k]} ${v === null || v === undefined ? '–' : fmtScore(v)}`;
    });
    const unrated = SCORE_KEYS.every(k => b[`${k}_score`] === null || b[`${k}_score`] === undefined);
    return `<div class="score-line ${unrated ? 'unrated' : ''}">${esc(parts.join(' · '))}</div>`;
}

const benefitsState = { company: null, jobId: null, record: null };

function bMessage(text, isError = false) {
    const el = document.getElementById('bMessage');
    el.textContent = text;
    el.classList.toggle('error', isError);
    el.classList.toggle('hidden', !text);
}

async function openBenefits(company, jobId = null) {
    benefitsState.company = company;
    benefitsState.jobId = jobId;
    document.getElementById('bTitle').textContent = `${company} — benefits`;
    bMessage('');
    document.getElementById('benefitsModal').classList.remove('hidden');
    renderBenefits(await api(`/api/benefits?company=${encodeURIComponent(company)}`));
}

function closeBenefits() {
    document.getElementById('benefitsModal').classList.add('hidden');
    refreshAll().then(() => { if (state.openJobId) openJob(state.openJobId, false); });
}

function renderBenefits(record) {
    benefitsState.record = record;
    const lookup = record.lookup || {};
    const suggested = lookup.scores || {}, reasons = lookup.score_reasons || {};
    document.getElementById('bScores').innerHTML = SCORE_KEYS.map(k => {
        const scale = state.benefitScales[k];
        const levels = Object.entries(scale.levels).sort((a, b) => b[0] - a[0]).map(([n, d]) => `${n} ${d}`).join(' · ');
        const sug = suggested[k];
        return `<label>${esc(scale.label)}
            <input type="number" id="bScore-${k}" min="0" max="4" step="0.25" value="${esc(fmtScore(record[`${k}_score`]))}">
            <div class="scale">${esc(levels)}</div>
            ${sug !== undefined && sug !== null ? `<div class="suggest">Calculated: <strong>${esc(fmtScore(sug))}</strong>
                ${+sug !== +record[`${k}_score`] ? `<a onclick="document.getElementById('bScore-${k}').value='${esc(fmtScore(sug))}'">use</a>` : '✓'}
                <div class="reason">${esc(reasons[k] || '')}</div></div>`
              : (k === 'commute' && record.looked_up_at ? '<div class="suggest"><div class="reason">Hybrid/on-site depends on the drive — rate it yourself</div></div>' : '')}
        </label>`;
    }).join('');
    document.getElementById('bNotes').value = record.notes || '';
    document.getElementById('bUrl').value = record.benefits_url || '';

    const btn = document.getElementById('bLookupBtn');
    btn.disabled = !state.hasBenefitsAI;
    document.getElementById('bLookupHint').textContent = state.hasBenefitsAI
        ? `Uses ${state.benefitsAI} (a few cents with web search) · ${state.aiLookups} lookup${state.aiLookups === 1 ? '' : 's'} this month`
        : `Add ${state.benefitsAIKey} to .env to enable lookups`;

    const facts = lookup.facts || [];
    if (!record.looked_up_at) {
        document.getElementById('bFacts').innerHTML = '<p class="hint-inline" style="margin:12px 0 0">Not looked up yet.</p>';
        return;
    }
    const groups = {};
    facts.forEach(f => (groups[f.topic] = groups[f.topic] || []).push(f));
    const order = state.benefitTopicOrder;
    document.getElementById('bFacts').innerHTML = `
        <h3>Found ${esc(shortDate(record.looked_up_at))} <span class="hint-inline">via ${esc(lookup.method || '')}</span></h3>
        ${facts.length ? '' : '<p class="hint-inline" style="margin:0">Nothing specific found. Try adding the company\'s benefits page link above and look up again.</p>'}
        ${order.filter(t => groups[t]).map(t => `
            <div class="fact-group"><h4>${esc(state.benefitTopics[t])}</h4>
            ${groups[t].map(f => {
                const url = safeUrl(f.source_url);
                return `<div class="fact ${f.verified ? '' : 'unverified'}">
                    ${esc(f.summary)}
                    ${f.quote ? `<blockquote>“${esc(f.quote)}”</blockquote>` : ''}
                    <div class="src">${url ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${esc(new URL(f.source_url).hostname)}</a>` : esc(f.source_url || '')}
                        · ${f.verified ? 'quote checked against the page' : 'from web search — verify'}</div>
                </div>`;
            }).join('')}</div>`).join('')}`;
}

function benefitsForm() {
    const body = { company: benefitsState.company, notes: document.getElementById('bNotes').value.trim(),
                   benefits_url: document.getElementById('bUrl').value.trim() };
    SCORE_KEYS.forEach(k => { body[`${k}_score`] = document.getElementById(`bScore-${k}`).value; });
    return body;
}

async function saveBenefits(button) {
    button.disabled = true;
    try {
        renderBenefits(await api('/api/benefits', { method: 'PUT', body: benefitsForm() }));
        bMessage('Saved.');
    } catch (e) {
        bMessage(e.message, true);
    } finally {
        button.disabled = false;
    }
}

async function lookupBenefits(button) {
    button.disabled = true;
    button.textContent = 'Looking up… (up to a minute)';
    bMessage('');
    try {
        // Save typed scores/notes first so the lookup result doesn't overwrite them on screen.
        await api('/api/benefits', { method: 'PUT', body: benefitsForm() });
        const record = await api('/api/benefits/lookup', { method: 'POST', body: {
            company: benefitsState.company, job_id: benefitsState.jobId,
            benefits_url: document.getElementById('bUrl').value.trim() } });
        state.aiLookups = record.ai_lookups_this_month;
        renderBenefits(record);
        const filled = (record.filled || []).map(k => state.benefitScales[k].label);
        const n = record.lookup.facts.length;
        bMessage(`Found ${n} fact${n === 1 ? '' : 's'}. ` + (filled.length
            ? `Filled in ${filled.join(', ')} from what was found. `
            : '') + 'Scores you had already set were left as they were; calculated values are shown under each box.');
    } catch (e) {
        bMessage(e.message, true);
    } finally {
        button.disabled = !state.hasBenefitsAI;
        button.textContent = 'Look up benefits';
    }
}


// --- tailor resume ----------------------------------------------------------------------------------
// For one job (Jen's KAN-31): her resume section by section. Professional Summary, the skills sections and
// each job's bullets worth changing, each with current vs suggested text, a summary of the changes and an
// editable box with "Save to New Resume". Saved boxes are kept per job (black on light gray); a box she
// changes after saving goes back to gray on white until she saves it again. "Preview New Resume" shows the
// new resume with what's still missing, and its Save downloads the Word file. Her own resume isn't changed.

state.tailor = null;

// Each job gets its own color, by its order on her resume (more jobs reuse the extra colors).
const TAILOR_JOB_COLORS = [
    ['#c2410c', '#fff1e0'], ['#0f766e', '#dcf5f1'], ['#1d4ed8', '#e3ecfc'], ['#6d28d9', '#efe7fc'],
    ['#be123c', '#fde7ec'], ['#4d7c0f', '#eef6dc'], ['#92400e', '#f7ebdc'], ['#334155', '#e8edf3'],
];

function tailorModal() {
    let modal = document.getElementById('tailorModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'tailorModal';
        modal.className = 'rank-modal hidden';
        modal.onclick = e => { if (e.target === modal) closeTailor(); };
        document.body.appendChild(modal);
    }
    return modal;
}

// Boxes she typed in and hasn't saved.
function tailorUnsaved() {
    const t = state.tailor;
    if (!t || !t.result) return [];
    return [...t.touched].filter(id => t.boxes[id] !== t.result.saved[id]);
}

function closeTailor() {
    if (tailorUnsaved().length && !confirm('Close without saving the changed boxes? (Saved boxes are kept.)')) return;
    tailorModal().classList.add('hidden');
    state.tailor = null;
}

function tailorShell(jobId, body) {
    const card = document.getElementById(`job-${jobId}`);
    const title = card ? card.querySelector('.job-title').textContent : '';
    const company = card ? card.querySelector('.job-sub').textContent : '';
    const modal = tailorModal();
    modal.innerHTML = `<div class="rank-modal-box tailor-box">
        <div class="tl-head">
            <div class="tl-head-title"><h3>Tailor Resume</h3>
                <div class="hint">${esc(title)}${company ? ' at ' + esc(company) : ''}</div></div>
            <div class="tl-head-actions" id="tailorActions"></div>
            <button class="fill-x" title="Close" onclick="closeTailor()">✕</button>
            <div id="tailorFlash" class="tl-flash hidden"></div>
        </div>
        <div id="tailorBody">${body}</div></div>`;
    modal.classList.remove('hidden');
}

// A message in the window's header (the page's message bar is behind the window).
function tailorFlash(text, isError = false) {
    const el = document.getElementById('tailorFlash');
    if (!el) return showMessage(text, isError);
    el.textContent = text;
    el.classList.toggle('error', isError);
    el.classList.remove('hidden');
    clearTimeout(tailorFlash.timer);
    tailorFlash.timer = setTimeout(() => el.classList.add('hidden'), isError ? 10000 : 6000);
}

function tailorHeadActions() {
    const t = state.tailor, r = t && t.result;
    const el = document.getElementById('tailorActions');
    if (!el || !r) return;
    const listing = /^https?:\/\//i.test(r.listing || '')
        ? `<a href="${esc(r.listing)}" target="_blank" rel="noopener">go to listing</a>` : '';
    el.innerHTML = t.preview
        ? `${listing}`
        : `<a href="#" onclick="askTailorAgain(); return false;" title="Get new suggestions (saved boxes are kept)">ask again</a>
           ${listing}
           <button type="button" class="tl-btn" onclick="previewTailored(this)">Preview New Resume</button>`;
}

async function openTailor(jobId, again = false) {
    const old = state.tailor;
    state.tailor = { jobId, boxes: {}, touched: new Set(), preview: null };
    if (again && old && old.jobId === jobId) {  // keep what she typed
        old.touched.forEach(id => { state.tailor.boxes[id] = old.boxes[id]; state.tailor.touched.add(id); });
    }
    tailorShell(jobId, `<p class="hint">Reading the listing and resume… (about a minute${again ? '' : ' the first time'})</p>`);
    try {
        const r = await api(`/api/jobs/${jobId}/tailor`, { method: 'POST', body: { again } });
        if (!state.tailor || state.tailor.jobId !== jobId) return;  // closed meanwhile
        state.tailor.result = r;
        renderTailor();
    } catch (e) {
        if (!state.tailor || state.tailor.jobId !== jobId) return;
        document.getElementById('tailorBody').innerHTML = `<p class="fill-note">${esc(e.message)}</p>
            <div class="buttons"><button type="button" class="secondary" onclick="closeTailor()">Close</button></div>`;
    }
}

function askTailorAgain() {
    openTailor(state.tailor.jobId, true);
}

// The suggested text with the words that differ from her current text in bold (word-level comparison).
function tailorDiffHtml(before, after) {
    const a = before.split(/\s+/).filter(Boolean), b = after.split(/\s+/).filter(Boolean);
    const same = (x, y) => x.toLowerCase().replace(/[.,;:]+$/, '') === y.toLowerCase().replace(/[.,;:]+$/, '');
    const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i--)
        for (let j = b.length - 1; j >= 0; j--)
            dp[i][j] = same(a[i], b[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const kept = new Array(b.length).fill(false);
    for (let i = 0, j = 0; i < a.length && j < b.length;) {
        if (same(a[i], b[j])) { kept[j] = true; i++; j++; }
        else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
        else j++;
    }
    let out = '', bold = false;
    b.forEach((word, j) => {
        if (!kept[j] && !bold) { out += (j ? ' ' : '') + '<b>'; bold = true; }
        else if (kept[j] && bold) { out += '</b> '; bold = false; }
        else if (j) out += ' ';
        out += esc(word);
    });
    return out + (bold ? '</b>' : '');
}

// What's in a box: what she typed, else what she saved, else the suggestion.
function tailorBoxValue(id, suggestion) {
    const t = state.tailor;
    if (id in t.boxes) return t.boxes[id];
    return id in t.result.saved ? t.result.saved[id] : suggestion;
}

function tailorBoxState(id) {
    const t = state.tailor;
    const saved = t.result.saved[id];
    if (saved === undefined) return { cls: '', note: 'Not in the new resume yet' };
    if (t.boxes[id] !== undefined && t.boxes[id] !== saved) return { cls: '', note: 'Changed since it was saved: save again to use this text' };
    return { cls: 'saved', note: 'Saved to the new resume · <a href="#" onclick="tailorUnsave(\'' + id + '\'); return false;">take it out</a>' };
}

function tailorBoxHtml(id, suggestion) {
    const value = tailorBoxValue(id, suggestion);
    const target = state.tailor.result.targets[id];
    const rows = target.kind === 'section' ? Math.min(18, Math.max(4, value.split('\n').length + 1))
        : Math.min(10, Math.max(3, Math.ceil(value.length / 95) + 1));
    const st = tailorBoxState(id);
    return `<textarea class="tl-box ${st.cls}" data-t="${esc(id)}" rows="${rows}"
            ${target.kind === 'section' ? 'placeholder="one item per line"' : ''} oninput="tailorTyped(this)">${esc(value)}</textarea>
        <div class="tl-actions"><span class="tl-state" data-state="${esc(id)}">${st.note}</span>
            <button type="button" class="tl-btn" onclick="tailorSaveBox('${esc(id)}', this)">Save to New Resume</button></div>`;
}

function tailorRefreshBox(id) {
    const st = tailorBoxState(id);
    document.querySelectorAll(`#tailorBody textarea[data-t="${id}"]`).forEach(box => box.classList.toggle('saved', st.cls === 'saved'));
    document.querySelectorAll(`#tailorBody [data-state="${id}"]`).forEach(n => { n.innerHTML = st.note; });
}

function tailorTyped(box) {
    const id = box.dataset.t;
    state.tailor.boxes[id] = box.value;
    state.tailor.touched.add(id);
    tailorRefreshBox(id);
}

async function tailorSaveBox(id, button) {
    const t = state.tailor;
    const box = document.querySelector(`#tailorBody textarea[data-t="${id}"]`);
    const text = box ? box.value : t.boxes[id];
    button.disabled = true;
    try {
        const r = await api(`/api/jobs/${t.jobId}/tailor/box`, { method: 'POST', body: { target: id, text } });
        t.result.saved = r.saved;
        t.boxes[id] = text;
        t.touched.delete(id);
        tailorRefreshBox(id);
    } catch (e) {
        tailorFlash(e.message, true);
    } finally {
        button.disabled = false;
    }
}

async function tailorUnsave(id) {
    const t = state.tailor;
    try {
        const r = await api(`/api/jobs/${t.jobId}/tailor/box`, { method: 'POST', body: { target: id, text: null } });
        t.result.saved = r.saved;
        t.touched.add(id);
        tailorRefreshBox(id);
    } catch (e) {
        tailorFlash(e.message, true);
    }
}

function tailorWarn(words) {
    return words && words.length
        ? `<div class="tailor-warn">New to the resume: ${words.map(esc).join(', ')}. Keep it only if it's true.</div>` : '';
}

function tailorPart(label, colors, inner) {
    return `<section class="tl-part" style="--tl-c: ${colors[0]}; --tl-bg: ${colors[1]}">
        <h4 class="tl-label">${esc(label)}</h4>${inner}</section>`;
}

function tailorSummaryHtml() {
    const r = state.tailor.result;
    const ids = Object.keys(r.targets).filter(id => r.targets[id].kind === 'summary');
    if (!ids.length) return '';
    return tailorPart('Professional Summary', ['#222', '#e5e7eb'], ids.map(id => {
        const target = r.targets[id];
        const s = r.summary.find(x => x.target === id);
        const suggested = s ? s.text : target.current;
        return `<div class="tl-card">
            ${tailorWarn(s && s.unsupported)}
            <div class="tl-field"><b>Current:</b> ${esc(target.current)}</div>
            <div class="tl-field"><b>Suggested:</b> ${s ? tailorDiffHtml(target.current, s.text) : esc(target.current)}</div>
            <div class="tl-why"><b>Summary of changes:</b> ${s ? esc(s.why || 'Reworded for this listing.') : 'No change suggested for this job.'}</div>
            ${tailorBoxHtml(id, suggested)}
        </div>`;
    }).join(''));
}

function tailorSectionHtml(s) {
    // "Key Skills Added", "Artifacts Added", "Tools Added"
    const word = /artifact/i.test(s.name) ? 'Artifacts' : /tool|technolog/i.test(s.name) ? 'Tools' : s.name;
    const added = new Set(s.added.map(x => x.toLowerCase()));
    const suggested = s.suggested.map(x => added.has(x.toLowerCase()) ? `<b>${esc(x)}</b>` : esc(x)).join(' • ');
    const list = items => items.length ? items.map(esc).join(' • ') : '<span class="hint">none</span>';
    return tailorPart(s.name, ['#1e7b34', '#e3f6e5'], `<div class="tl-card">
        ${tailorWarn(s.unsupported)}
        <div class="tl-field"><b>Current:</b> ${esc(s.current.join(' • '))}</div>
        <div class="tl-field"><b>Suggested:</b> ${suggested}</div>
        <div class="tl-why"><b>Summary of Changes</b>
            <div class="tl-sub"><b>${esc(word)} Added:</b> ${list(s.added)}</div>
            <div class="tl-sub"><b>${esc(word)} Removed:</b> ${list(s.removed)}</div>
            <div class="tl-sub"><b>Summary of additional changes:</b> ${esc(s.why || 'None.')}</div>
        </div>
        ${tailorBoxHtml(s.target, s.suggested.join('\n'))}
    </div>`);
}

function tailorJobsHtml() {
    const r = state.tailor.result;
    return r.jobs.map((job, n) => {
        const bullets = r.bullets.filter(b => r.targets[b.target].job === job);
        if (!bullets.length) return '';
        return tailorPart(job, TAILOR_JOB_COLORS[n % TAILOR_JOB_COLORS.length], bullets.map(b => {
            const target = r.targets[b.target];
            return `<div class="tl-card tl-bullet">
                <div class="tl-num">${target.number}.</div>
                <div class="tl-bullet-body">
                    ${tailorWarn(b.unsupported)}
                    <div class="tl-field"><b>Current:</b> ${esc(target.current)}</div>
                    <div class="tl-field"><b>Suggested:</b> ${tailorDiffHtml(target.current, b.text)}</div>
                    <div class="tl-why"><b>Summary of Changes</b>
                        <div class="tl-sub"><b>ATS Keywords:</b> ${b.keywords.length ? b.keywords.map(esc).join(', ') : '<span class="hint">none</span>'}</div>
                        <div class="tl-sub"><b>Qualifications:</b> ${b.qualifications.length
                            ? `<ul>${b.qualifications.map(q => `<li>${esc(q)}</li>`).join('')}</ul>` : '<span class="hint">none</span>'}</div>
                    </div>
                    ${tailorBoxHtml(b.target, b.text)}
                </div>
            </div>`;
        }).join(''));
    }).join('');
}

function renderTailor() {
    const t = state.tailor, r = t.result;
    t.preview = null;
    tailorHeadActions();
    const src = r.source
        ? `Starting from <b>${esc(r.source.name)}</b>${r.source.from === 'upload'
            ? ` (loaded ${esc(r.source.at)} with "Load resume file…")` : ' (in the profile folder)'}.` : '';
    const jobs = tailorJobsHtml();
    document.getElementById('tailorBody').innerHTML = `
        <p class="hint">${src} Each box starts with the suggestion: edit it as you like, then click
           <b>Save to New Resume</b>. Only saved boxes go into the new resume; the original resume file isn't changed.</p>
        ${tailorSummaryHtml()}
        ${r.sections.map(tailorSectionHtml).join('')}
        ${jobs || '<p class="hint">No bullet changes suggested: the resume’s bullets already cover what this listing asks for.</p>'}`;
}

async function previewTailored(button) {
    const t = state.tailor;
    button.disabled = true;
    try {
        t.preview = await api(`/api/jobs/${t.jobId}/tailor/preview`);
        renderTailorPreview();
    } catch (e) {
        tailorFlash(e.message, true);
        button.disabled = false;
    }
}

function renderTailorPreview() {
    const t = state.tailor, p = t.preview;
    tailorHeadActions();
    const unsaved = tailorUnsaved().length;
    const lines = p.paragraphs.map(x => `<div class="tl-pv-${x.kind}${x.changed ? ' tl-pv-changed' : ''}">${esc(x.text)}</div>`).join('');
    const kw = p.missing.keywords, qs = p.missing.qualifications;
    document.getElementById('tailorBody').innerHTML = `
        <p class="hint">${p.changes ? `The new resume with ${p.changes} saved change${p.changes === 1 ? '' : 's'} (highlighted).`
            : 'Nothing is saved to the new resume yet, so this is the resume as it is.'}
            ${unsaved ? `<b>${unsaved} box${unsaved === 1 ? ' has' : 'es have'} changes that aren't saved</b> and aren't included.` : ''}</p>
        <div class="tl-preview">${lines}</div>
        <section class="tl-part tl-missing" style="--tl-c: #222; --tl-bg: #fff">
            <h4 class="tl-label">Still Missing</h4>
            <div class="tl-card">
                <div class="tl-field"><b>ATS Keywords:</b> ${kw.length ? kw.map(esc).join(', ') : 'none: all of them are in the new resume'}</div>
                <div class="tl-field"><b>Qualifications:</b> ${qs.length
                    ? `<ul>${qs.map(q => `<li>${esc(q)}</li>`).join('')}</ul>` : 'none: the new resume covers all of them'}</div>
            </div>
        </section>
        <div class="buttons">
            <button type="button" class="add-btn" onclick="downloadTailored(this)">Save</button>
            <button type="button" class="secondary" onclick="renderTailor()">Continue editing</button>
        </div>`;
    document.querySelector('#tailorModal .rank-modal-box').scrollTop = 0;
}

// Save downloads the Word file (the browser puts it in Downloads).
async function downloadTailored(button) {
    const t = state.tailor;
    button.disabled = true;
    try {
        const response = await fetch(`/api/jobs/${t.jobId}/tailor/download`);
        if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            throw new Error(data.error || `Request failed (${response.status})`);
        }
        const blob = await response.blob();
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = t.result.file_name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 10000);
        tailorFlash(`Downloaded ${t.result.file_name} to the Downloads folder.`);
    } catch (e) {
        tailorFlash(e.message, true);
    } finally {
        button.disabled = false;
    }
}

// --- tab check-ins: close the server window with the app -----------------------------------
// Started from the desktop shortcut, the server stops once every tab of the app is closed, and its
// command window closes with it. Each tab checks in when it loads and every minute (that also
// re-registers it if the server restarted), and says goodbye when it's closed or reloaded; a reload
// checks back in within the server's grace period. See jobsearch/autoexit.py.
const TAB_ID = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function tabSignal(kind) {
    const body = JSON.stringify({ tab: TAB_ID });
    if (kind === 'close' && navigator.sendBeacon) {
        navigator.sendBeacon('/api/tab/close', new Blob([body], { type: 'application/json' }));
        return;
    }
    fetch(`/api/tab/${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
                                keepalive: true }).catch(() => {});
}

tabSignal('ping');
setInterval(() => tabSignal('ping'), 60000);
window.addEventListener('pagehide', () => tabSignal('close'));
// Back/forward can bring a page back from the browser's cache without reloading it.
window.addEventListener('pageshow', e => { if (e.persisted) tabSignal('ping'); });
