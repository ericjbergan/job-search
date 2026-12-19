# Job Search

A small Flask app for running job searches on demand and tracking the results in SQLite.

- **Searches** go through the [JSearch API](https://www.openwebninja.com/api/jsearch) (Google for Jobs results, which include LinkedIn, ZipRecruiter, Monster, company sites and more). Save a search and re-run it with one click; jobs already saved are skipped and new ones are flagged.
- **Companies** you're watching are searched directly on their own careers site (free, no API quota) using the same search their careers page uses. Supported platforms: Workday, Oracle, UKG, ADP, Eightfold, iCIMS (Jibe), Radancy, Phenom, Rippling, Amazon, Greenhouse, Lever and Ashby. Results are filtered by title keywords and locations. Companies on other platforms fall back to a JSearch "*keywords* at *company*" query, which uses API quota.
- **Starter data:** a brand-new database is loaded once from `seed/seed.json` — 56 Columbus-area companies (priority, Glassdoor rating, notes) and two saved Business Analyst searches.
- **Benefits:** each job shows the benefits its posting mentions (401(k) match, PTO days, pension, bonus, tuition, parental leave...). A **Benefits** panel — from any job, even if its company isn't saved, or from the company list — holds Retirement / Sick & PTO / Commute / Bonus scores on the spreadsheet's 1-4 scales plus notes. **Look up benefits** (needs `OPENAI_API_KEY`) follows "benefits" links from the listing and careers site and has ChatGPT pull out facts, keeping each one's quote and source; quotes are checked against the page. When no page can be found it uses ChatGPT web search instead (marked "verify"). Suggested scores never overwrite the ones you've entered.
- **Tracking:** every job gets a status (new, interested, applied, interviewing, offer, accepted, offer declined, rejected,
  not a fit) and notes. Re-running a search never overwrites them.
  Marking a job **Not a fit** asks why (Location, Government Clearance, Interest, Qualifications, No longer available):
  pick one or more. Cancel leaves the status as it was. Optional **Not a fit Notes** (up to 500 characters, one box
  however many reasons) go under the reasons, then Save. The reasons show as one tag on the card ("Why: Location,
  Qualifications"; hover for the notes; ✎ means it has some), and clicking it changes the reasons
  or notes, or adds reasons to jobs marked before reasons existed. The Not a fit tab shows how many jobs have each
  reason; a job with several counts under each.
- **An open job** (KAN-58) takes the card's place in the list, laid out as in the mockup:
  - **Top left:** the company (a red **+** saves it to Companies when it isn't there yet), job title, reference
    number, location and pay (each only when known), the **Status** dropdown (the only place status changes once a
    job is open) and, on every status except New, **Interest** (red High, orange Medium, gray Low, or empty). Then
    the tags, in order: work style, Full Time / Contractor, Added by Hand, where it was found ("Glassdoor"), then
    No description, No benefits ratings and the Not a fit reasons. Under them, the benefits the listing mentions;
    the **BENEFITS** title opens the company's Benefits window. **Edit** changes the company, title, reference
    number, location, pay, work style and where it was found.
  - **Top right:** the rank numbers (Overall, Qualify, Interest, Salary Rating), or "Not ranked"; below them the
    dates: Offer Extended, Interviews 1-4, Resume Submitted, Cover Letter Submitted, Response to Resume, then Date
    Posted, Date Added and Closing Date (those three always, "not specified" when blank). Each shows only when it has
    a date; after the last interview with a date, an **Interview 2 scheduled** link asks for the next one's date.
    **Edit** changes all of these dates.
  - **Toggles**, all closed when a job is opened and one open at a time: **Notes**, **Job Description** (Go to
    listing and Tailor resume; open, also Reload from listing and Change listing link, and a resizable description),
    **Ranking** (New and Interested jobs that have been ranked), **Application Details** (once Resume Submitted has a
    date), **Interview Details** (once Interview 1 has one: each interview with its notes beside it) and **Offer
    Details** (once Offer Extended has one: Offer Status and Offer Notes). Each box's Edit turns into Save Details
    and Cancel.
  - An open job has its status colour on both sides and a background by status (KAN-69): New light green, Interested
    light yellow (#FFF8E1), Applied light blue, Interviewing light purple, Offer and Accepted light brown (#ECDFD0, with brown borders),
    Offer Declined light gray, Rejected white, Not a fit medium gray (with black borders). Every status has the same
    layout, open or closed. The boxes and toggles in it stay light gray (white while being edited). Clicking the
    background, the company name or the job title closes the job. Changing a job's status closes every open job
    and toggle (KAN-72).
    The gray line of extra facts (pay as posted, found via, also on other sites, first and last seen) is no longer
    shown; those are still saved.
- **A closed job** (KAN-65), as in the mockup: the company, job title, reference number (KAN-70), location, pay
  and status on the left, with the dates for its status in a row beside the status (KAN-73);
  Interest (when set, not on New jobs) and the rank numbers in the middle; on the right the same tags as an open job
  and the benefits the listing mentions. The dates by status:
  - New, Interested, Not a fit: Date Posted and Closing Date ("not specified" when blank)
  - Applied: Resume Submitted, plus Cover Letter Submitted when a cover letter was sent
  - Rejected: Response to Resume
  - Interviewing: every interview dated today or later; when they're all past, only the last one
  - Offer, Offer Declined and Accepted: Offer Extended

  Nothing on a closed card is a link or button (the old Interested / Applied / Not a fit buttons, Interest buttons
  and Save company are gone; the red **+** is only on an open job). Click it to open it, or **drag it onto a status
  tab** above the list (not "All") to change its status: it asks the same things the Status dropdown does (why it's
  not a fit, the application details, the Interview 1 date, the offer details...), and cancelling leaves it as it was.
- **Job Application Details** (Resume Submitted, Response, Cover letter, Resume Update page, copy location,
  Chances, Application Notes): marking a job Applied opens them to fill in (all optional; Save or Skip). Moving a job
  back to New or Interested asks whether to keep them (and the interview and offer details): Yes keeps them hidden
  until it's Applied again, No clears them.
- **Response to Resume** is filled in with today's date when a job is set to Interviewing, Offer or Rejected and it's
  empty. When it already has a date, Interviewing and Rejected ask whether to replace it (Yes: today's date; No: keep
  it). Interviewing then asks for the **Interview 1** date (starts empty; Skip to add it later). Interviews 2-4 and
  their notes are under Interview Details. The old Interview checkbox is gone and the old Interview Notes became
  Interview 1 Notes.
- **Offers:** setting a job to Offer fills in **Offer Extended** with today's date (asking first when it already has
  one), then asks for **Offer Status** (Accepted or Declined) and **Offer Notes**, both optional. Accepted moves the job
  to **Accepted** and Declined to **Offer Declined**, in that window or later with Edit; clearing Offer Status moves it
  back to Offer. Accepted and Offer Declined jobs aren't ranked.
- **Closing soon:** New and Interested jobs closing between today and 3 days from now are highlighted pink. The closing
  date comes from the listing when it gives one; it can also be set or changed with the Edit by the job's dates, and a
  date set there isn't replaced by the listing's.
- **Change listing link:** under an open job's Job Description, point **Go to listing** at a better page (like the company's own
  site), or **Add listing link** when there's none. When the job has a description, the app asks whether to change it:
  **Yes** reads the new page for its description and fills in details the job is missing (never replacing ones it
  has or that were edited); **No** keeps it. Red notes above the description (not saved in it) say when the link changed
  and what the previous one was (latest change only), and, while the description is from the old site, that the two
  are from different websites. That note goes away once the description comes from the new link: Reload from
  listing, or pasting it in the box under the note. Search re-runs don't put the old link back.
- **Search tools sidebar** (KAN-62): Company Search, JSearch, Resume & Interests and Skills & Certifications, all
  closed when the app opens. Opening one closes the others and moves it below the closed ones; Company Search's
  Check selected, Check all and + Add buttons show only while it's open. The button left of **Job Search** hides the
  sidebar so the job list fills the page, and shows it again with the same tool still open. Nothing is remembered
  between visits: the app always starts with the sidebar showing and every tool closed.
- **Back up** saves a dated copy of `jobs.db` (`jobs-YYYY-MM-DD.db`, one per day) to a **Job Search backups** folder in OneDrive, which syncs it off the computer. Set `BACKUP_DIR` in `.env` to use a different folder. The database is never pushed to GitHub: the repo is public.

## Setup (Windows)

1. Install Python 3 (with "Add to PATH" checked).
2. Clone the repo and double-click `setup.bat`. It installs the requirements, creates `.env`, and puts a **Job Search** shortcut on the desktop.
3. Open `.env` and paste your JSearch key after `JSEARCH_API_KEY=`.
4. Double-click **Job Search** on the desktop. The app opens at http://localhost:5001.

The app's server runs in a command window that starts minimized on the taskbar (the start script minimizes it itself, since Windows Terminal ignores a shortcut's Minimized setting; a window flashes for a moment first). Its lines are a log of the browser's requests to the app, all on this computer. Leave it open while using the app; closing it stops the app. When the shortcut started it, the app also stops on its own about 15 seconds after the last Job Search tab is closed (a page refresh doesn't count), and the window closes. It waits for anything still running, like Rank Jobs, to finish first. A tab the browser put to sleep still counts as open. Starting the app with `py -3 app.py` leaves this off; set `JOBSEARCH_AUTO_EXIT=1` to turn it on.

The database (`jobs.db`) is created on first run and loaded with the starter companies and searches. The server reloads itself when Python files change, so refreshing the page is enough to pick up edits.

## Ranking jobs

Paste the resume (or load a .docx/.txt) and the interests (three lists: work you like, fine in small doses,
keep to a minimum) in the **Resume & Interests** card, then click **Rank Jobs** above the job list. Every
job except Applied, Rejected and Not a fit gets rank numbers, shown in the middle of each job card:

- **Qualify** and **Interest**: Claude Sonnet compares each listing with the resume and interest lists
  (only when Rank Jobs is clicked, never on its own), and the jobs are ranked 1 = best. Click the label
  (or the link in an opened job's Ranking) for **Qualification Insights**, every qualification in the listing
  marked Full match, Partial Match or No match, or **Interest Insights**, every job summary point marked
  Work you like, Fine in small doses, Keep to a minimum or No Interest Level Found. Both windows group the lines,
  least-wanted first (No match, Partial Match, Full match; or by interest level under **Responsibilities**), each
  group with its name in a gray bar across the top and its share of the listing's lines on the left (Qualification
  Insights laid out this way in KAN-67). A qualification that requires a degree (Bachelor's, Master's, MBA,
  PhD...) with no way around it ("or equivalent experience", "or 4 years of experience", "preferred") counts as No
  match and is listed first, in bold (KAN-64).
  Each No Interest Level Found line has a red **+** (KAN-68): pick Work you like, Fine in small doses or Keep to a
  minimum and Save, and the line moves to that group and is added to that list in Resume & Interests. Jobs already
  read keep their reads (no new AI reads); the added line counts for jobs read from then on.
  Jobs ranked before Insights existed are read once more the next time Rank Jobs is clicked, or right away
  with the window's **Read this listing now** button (one AI read).
- **Salary Rating** on the top of the pay range: 5 = $135k+, 4 = $125-135k, 3 = not listed,
  2 = $120-125k, 1 = under $120k.
- **Retirement, Sick & PTO, Bonus**: the company's 1-4 ratings from the Benefits panel (2 = no info);
  **Commute**: the spreadsheet's 0-4 scale from work style and distance.
- **Overall**: Qualify ×3, Interest ×3, Salary ×2, Retirement ×2, Sick & PTO ×1, Commute ×1, Bonus ×1.
  Qualify and Interest count by their rank, so they carry their full weight. Sort by **Overall rank**.
  The score shows as a whole number, but jobs are ranked by the exact score; exact ties go to the better
  Interest rank, then the higher Salary rating, then the better Qualify rank. Jobs equal on all of those share a rank.

The job seeker's name and contact details never go to the AI. The name and contact lines at the top of the resume
are left out (name, address, phone, email, LinkedIn), and the name, emails, phone numbers and web addresses are taken
out of the rest. Tailor resume does the same. The resume file itself keeps them all.

Opening a job shows the full breakdown, where you can also set your own Qualify / Interest score.
The resume and interests stay in the local database.

## Tailoring the resume to a job

Open a job and click **Tailor resume**. It starts from the Word resume last loaded with
**Load resume file…** (kept in the database), or `profile/Resume.docx` if none has been loaded. Claude Sonnet
reads it against the listing, and the window goes through the resume section by section:

- **Professional Summary** (gray): current, suggested (new words in bold) and a summary of the changes.
- **Skills sections** (green: Key Skills, Common Artifacts Produced, Recent Tools & Technology): current,
  suggested, what was added and removed, and a summary of the other changes (such as why the order changed).
- **Experience**: one colored part per job (by its order on the resume: orange, teal, blue, purple, then more
  colors). It shows only the bullets worth changing, numbered as on the resume. Each has the ATS keywords it adds
  and the listing's qualifications it addresses.

Each has a box that starts with the suggestion. Edit it, then click **Save to New Resume**. A saved box turns
black on light gray; edited again, it goes back to gray on white until it's saved again. Saved boxes are
kept per job, so the window can be closed and picked up later.

The header stays at the top while scrolling. It has **go to listing** (opens the listing in a new window),
**ask again** (new suggestions; saved boxes stay) and **Preview New Resume**. The preview shows the whole
new resume as text with the saved boxes highlighted, then **Still Missing**: the ATS keywords that aren't in the
new resume, and the listing's qualifications that the resume doesn't show and no saved bullet covers yet.
**Save** downloads `<Company>-<Job Title> - Suggested Resume.docx` (same layout as the original) to the Downloads
folder; **Continue editing** goes back with everything kept. The original resume file is never changed.

The AI's answer is checked before it's shown. Keywords must appear in the listing and be missing from the
resume. Qualifications must be copied from the listing. A bullet only claims the keywords its new text really
adds. Words new to the resume are flagged in red, so only what's true is kept. Names, contact details,
headings, employers, titles and dates can't be changed. Suggestions are kept per job, so reopening costs
nothing until the resume or listing changes.

## ChatGPT or Claude

Each AI step uses the service that did it best in a side-by-side test:

- **Reading listings** (pasted text, filling in missing details): ChatGPT (`OPENAI_API_KEY`). The two were about even.
- **Benefits lookups** (benefits pages and web search): Claude (`ANTHROPIC_API_KEY`). It found real figures with quotes.
- **Scoring Interested jobs** (resume and interests vs the listing): Claude Sonnet. It read the resume accurately and judged each job's mix of work; ChatGPT missed tools on the resume.
- **Tailor resume**: Claude Sonnet, suggesting summary, skills and bullet changes for a listing.

Change any of them in `.env` with `AI_LISTINGS`, `AI_BENEFITS`, `AI_MATCHING` or `AI_APPLICATIONS` (Tailor resume) (`openai` or `claude`). If the chosen
service's key isn't in `.env`, the other one is used, so a laptop with only an OpenAI key still works.
Optional model settings: `OPENAI_MODEL` (default gpt-4o-mini), `CLAUDE_MODEL` (default claude-haiku-5-5,
reads text) and `CLAUDE_WEB_MODEL` (default claude-sonnet-5-5, benefits web search) and `CLAUDE_MATCHING_MODEL` (default claude-sonnet-5-5, job scoring and Tailor resume).

To compare the two on the same saved jobs (nothing saved is changed), with both keys in `.env`:

    python compare_ai.py --jobs 10 --benefits "Cardinal Health"

This writes `ai-comparison.html` (git-ignored, since it holds job data) and opens it.

## API quota

JSearch's free plan has a small monthly allowance with a hard cap (no overage charges). Each search page (~10 jobs) uses one request; the header shows how many pages you've used this month. Direct careers-site checks don't use quota. **Check all** always checks the direct companies and asks before including the JSearch ones (yellow tag).

## Adding a company

Open **Company Search**, click **+ Add** and paste the careers page URL. These are recognized automatically:

| Platform | Example URL |
|---|---|
| Workday | `https://osu.wd1.myworkdayjobs.com/OSUCareers` |
| Oracle | `https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/jobs` |
| UKG | `https://recruiting.ultipro.com/PAR1025PNATB/JobBoard/<board-id>/` |
| ADP Workforce Now | `https://workforcenow.adp.com/...recruitment.html?cid=<cid>` |
| Eightfold | `https://<company>.eightfold.ai/careers?domain=<company>.com` |
| Rippling | `https://ats.rippling.com/joinroot/jobs` |
| Greenhouse / Lever / Ashby | `boards.greenhouse.io/stripe`, `jobs.lever.co/spotify`, `jobs.ashbyhq.com/ramp` |

Many companies put their own domain in front (e.g. `careers.nationwide.com` is Workday underneath). For those, and for iCIMS/Jibe, Radancy and Phenom sites, pick the **Job board** type by hand and fill in the **Board ID** (the form shows the expected format). Anything else uses JSearch.

In the company list, the company's **name** is a link that opens its careers page in a new window; clicking anywhere else on the row still filters the jobs to that company. A JSearch company keeps its careers page URL just for this link. The careers links in the starter data (`careers_links` in `seed/seed.json`) are filled in once on each database, only where a company's URL was blank.

Above the company list, **Filter:** narrows it by how each company is searched:
- **JSearch:** shows only the companies searched through JSearch. Those are worth checking by hand through their name link.
- **Career page:** shows only the companies whose careers site the app searches directly, and ticks them for **Check selected**, which is free.
- **none:** shows them all again and clears the ticks.

**Reset** also turns the filter off, but leaves the ticks alone.

After searching a company's site by hand, **Searched** on its row marks it as checked today, with **Undo** in
the message in case of a slip. Opening the site through the name link doesn't count. "checked X days ago" shows
whichever is newer: the Searched click or the app's Check, Check selected or Check all. **Sort** has
**Checked-Oldest to Newest** (never-checked companies first) and **Checked-Newest to Oldest** (never-checked last).

## Missing information

The **Missing information** checkbox above the job list shows New, Interested and Applied jobs that have no
description, or whose company is missing any of its benefit ratings (Retirement, PTO, Commute, Bonus). Other
statuses never show while it's checked. Badges say what's missing ("No description", "No Commute rating",
"No benefits ratings"). Fill descriptions with **Reload these from their listings**, and ratings with the
company's **Benefits** button.

**Title keywords** and **locations** are comma-separated. A job must have one of the keywords in its title; locations match anywhere in the job's location text ("dublin oh" matches "Dublin, Ohio" but not Dublin, Ireland). US-remote jobs always pass, and jobs listed only as "Multiple locations" are kept so you can look.

These connectors call the same endpoints the companies' own search pages use; they aren't official APIs, so a redesign can break one. A failed check shows "couldn't check *company*" — switch that company to JSearch or fix its board ID.

## Command line

```
python app.py                 # start the web UI on port 5001
python -m unittest            # run the tests (no network needed)
```
