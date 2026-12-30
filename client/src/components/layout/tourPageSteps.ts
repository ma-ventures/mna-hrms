import {
  at,
  btn,
  column,
  dropdown,
  either,
  grow,
  label,
  list,
  nav,
  pager,
  parent,
  refreshButton,
  search,
  sel,
  vis,
  type StepText,
  type TourStep,
} from './tourFinders';

/*
 * What the Tour button explains on each page, top to bottom as it appears on screen.
 * When a page gets a new control or column, add a step for it here.
 *
 * Steps whose element is not on the page (no permission, no data) are skipped, so a text
 * under `all` may describe something only some roles have. Say anything a new user must
 * know in a step that always shows, such as the list itself.
 */

type Find = () => Element | null;

/** One part of a page. `tab` opens that section of the page first. */
const part = (title: string, find: Find, text: string | StepText, tab?: string): TourStep => ({
  title,
  find,
  text: typeof text === 'string' ? { all: text } : text,
  optional: true,
  tab,
});

/** A page: what it is for (pointing at its menu item unless told otherwise), then its parts. */
const page = (path: string, title: string, text: string | StepText, parts: TourStep[], find: Find = nav(path)): TourStep[] => [
  { path, find, title, text: typeof text === 'string' ? { all: text } : text },
  ...parts.map((s) => ({ ...s, path })),
];

const pages = (what: string) => part('More pages', pager, `The list is split into pages. Move between the ${what} here.`);

const EMPLOYEES = page('/employees', 'Employees', 'The list of all employees and their profiles.', [
  part('Search', search('Search by name, email'), 'Type a name, email or employee ID. The list narrows as you type.'),
  part('Filters and sorting', at('emp-filters'), 'Narrow the list by department, team and status, and choose the order. It opens on active employees; pick On notice or Inactive to see people who are leaving or have left.'),
  part('Clear filters', btn('Clear filters'), 'Removes every filter and the search, so the full list shows again.'),
  part('Add or import employees', parent(btn('Add')), 'Add one employee, or click the arrow to import many from an Excel or CSV file or to refresh the list. Each new employee gets a welcome email with login details.'),
  part('Employee list', list('Employees'), 'One row per employee, with a tag for anyone on notice or inactive. Click a row to open the full profile.'),
  part('Department and team', column('Employees', 'Department'), 'Where the person works. The team decides which Team Lead approves their leave.'),
  part('Role', column('Employees', 'Role'), 'The role decides which pages this person can open in the portal.'),
  part('Assets', column('Employees', 'Assets'), 'Assets Assigned shows the company items this person has. Assign Assets means they have none yet: click it to give them one.'),
  part('KYE', column('Employees', 'KYE'), 'Shows whether identity documents are checked. After you check them, click Verify KYE to mark them verified.'),
  part('Row actions', column('Employees', 'Actions'), 'The eye opens the profile. The box archives the employee, so use it only for people who have left.'),
  pages('employees'),
]);

const PROFILE = page(
  '/employees/:id',
  'Employee profile',
  'The main details of this employee: photo, ID, job, department, team, contact, monthly salary, joining date and KYE status.',
  [
    part('Profile actions', at('emp-actions'), 'Refresh loads the latest details and Edit Details changes the profile. For an intern you can also convert to full-time (PPO) or reject the PPO. Archive is for people who have left.'),
    part('Complete Induction', btn('Complete Induction'), 'For emergencies only: marks the whole induction as passed, so this person goes straight to the dashboard. It is recorded in the audit log.'),
    part('Profile sections', at('emp-tabs'), 'Switch between the full profile, company assets, KYE and the ID card. The next steps open each one.'),
    part('Employment', at('emp-job'), 'Employee ID, role, department, team, job title, hire date, asset IDs and monthly gross salary.', 'profile:profile'),
    part('Personal details', at('emp-personal'), 'Phone, gender, date of birth, blood group, emergency contact and address. Blood group and emergency contact are printed on the ID card.', 'profile:profile'),
    part('Bank details', at('emp-bank'), 'Bank account and IFSC code for salary payment, and the KYE status. Use Edit Details to correct them.', 'profile:profile'),
    part('Assigned assets', at('emp-assets'), 'Laptops, phones, SIM cards and other items this person has, with serial numbers. Assign Assets gives them another one.', 'profile:assets'),
    part('KYE', at('emp-kyc'), 'Shows whether KYE is verified and when. After checking the documents offline, click Verify KYE here.', 'profile:vault'),
    part('ID card', at('id-modes'), 'The employee ID card: a digital one with a QR code, and a physical one to print.', 'profile:qr'),
    part('ID card photo and printing', at('id-actions'), 'Upload or change the photo, copy the contact card, or print. The photo comes from the biometric device until you upload one.', 'profile:qr'),
  ],
  grow(sel('main h1'), 240, 110),
);

const ATTENDANCE = page(
  '/attendance',
  'Attendance',
  {
    EMPLOYEE: 'Your daily attendance. It comes from the office biometric machine or the CRM app; you do not mark it here.',
    TEAM_LEADER: 'Daily attendance of your team, from the office biometric machine and the CRM app. Your own is in Employee View.',
    HR: 'Daily attendance of all employees, from the office biometric machine and the CRM app.',
  },
  [
    part('Late rule', at('att-policy'), 'The time after which a first punch counts as late.'),
    part('Unknown employee numbers', at('att-unmapped'), 'People who punched on the machine but are not in HRMS. Map the number to an employee or add a new one; their saved punches are then added to attendance.'),
    part('Sections of this page', either(vis('[role="tablist"]'), dropdown('Show')), {
      EMPLOYEE: 'Calendar shows your month and Corrections shows your requests to fix a punch. Punch log and Site visits appear once you have some.',
      all: 'Day shows everyone on one date, Calendar shows one person for a month, and Corrections holds requests to fix a punch. Punch log and Site visits appear when there are any.',
    }),
    { ...part('Machine status', label('Machine connected', 'Machine offline'), 'Shows whether the office biometric machine is connected. Rest the mouse on it to see when it last synced.'), phoneText: 'Shows whether the office biometric machine is connected.' },
    part('Sync machine', btn('Sync machine'), 'New punches arrive by themselves every 15 minutes. Click here to fetch them now.'),
    part('Resync all', btn('Resync all'), 'Sends every punch again from the 1st of last month. Use it after adding or linking an employee who was missing.'),
    part('Recalculate a day', parent(vis('input[aria-label="Day to recalculate"]')), 'Pick a finished day and click Recalculate to settle its half days and absences again, for example after fixing punches or leave.'),
    part('Request a correction', btn('Request a correction'), 'If a punch is missing or wrong, click here, choose the date, enter the correct times and write the reason. Leave the times empty to ask for the whole day as present.'),
    part('Refresh', refreshButton, 'Loads the latest attendance.'),

    part('Choose a day', at('day-toolbar'), 'Go to the previous or next day, or pick a date, and search for a person. Today is marked "Yet to be reconciled" because final statuses are settled overnight.', 'day'),
    part('Counts for the day', at('day-stats'), 'How many people are present, late, absent, on leave and working from home on this day.', 'day'),
    part('Present', at('day-Present'), 'Everyone who punched in, with In and Out times, a Late mark and hours worked. Click a person to open their calendar.', 'day'),
    part('Fix a punch time', vis('button[aria-label^="Edit attendance for"]'), "Click the pencil to correct someone's in or out time, or to mark the day as a full day, for example when the office closes early.", 'day'),
    part('Full day for all', at('day-full-all'), 'If the office closed early, click here to count this day as a full day for everyone who came in, with one reason. You can untick people first.', 'day'),
    part('Early punch-outs', at('day-early'), 'People who left before completing a full day show "Half day?" or "Under" some hours for now. The final status is set overnight.', 'day'),
    part('Not in yet', at('day-Not in yet'), 'People with no punch so far today who are not on leave.', 'day'),
    part('Absent', at('day-Absent'), 'People with no punch and no approved leave.', 'day'),
    part('On leave', at('day-On leave'), 'People on approved leave. LOP means loss of pay: the day is cut from salary.', 'day'),
    part('Working from home', at('day-Working from home'), 'People with approved work from home. There is no salary cut.', 'day'),

    part('Choose the month', at('cal-pick'), { EMPLOYEE: 'Choose the month and year to see.', all: 'Choose the employee, month and year to see.' }, 'calendar'),
    part('Pick an employee', at('cal-search'), { TEAM_LEADER: 'Type a name or ID to open that team member\'s month.', HR: 'Type a name or ID to open that person\'s month. People you opened recently are listed first.' }, 'calendar'),
    part('Totals of the month', at('cal-totals'), 'Days present, late or half days, absent or LOP days, and total hours in this month.', 'calendar'),
    part('What the colours mean', at('cal-legend'), 'Green is present, blue is week off or holiday, orange is late or half day, red is absent or LOP. Grey means no data.', 'calendar'),
    part('Calendar', at('cal-grid'), 'Each box is one day, coloured by status. Click a day to see its punches and details.', 'calendar'),
    { ...part('Photo', vis('button.photo-zoom'), 'Rest the mouse on the photo to enlarge it, or click it to see it full size.', 'calendar'), phoneText: 'Tap the photo to see it full size.' },
    part('Last 4 months', at('year-heatmap'), 'One small square for each day of the last 4 months. The darker the green, the longer the day; red is absent or leave, an outline is the week off. Click a square to open that day in the calendar above.', 'calendar'),
    part('Records', list('Attendance records'), 'In and out times, hours, status and where the punches came from, for each day of the month.', 'calendar'),

    part('Corrections', at('att-corrections'), {
      EMPLOYEE: 'Your requests to fix a punch: Waiting, Approved or Rejected. HR decides.',
      TEAM_LEADER: 'Requests from your team to fix a missed or wrong punch: Waiting, Approved or Rejected. HR decides on them.',
      all: 'Requests to fix a missed or wrong punch, with the date and reason. Click Approve or Reject on each waiting request, then confirm.',
    }, 'regularizations'),
    part('Punch log', list('Punches'), 'Every single punch as it was recorded: in or out, from which source, and when.', 'raw'),
    part('Site visits', list('Site visits'), 'Check-ins at project sites, with in and out times and how far from the site the person was.', 'site-visits'),
  ],
);

const SETTINGS_TEXT = "Opens the person's day, where you can set their office and whether their punches come from the app or the machine.";

const LIVE = page(
  '/live-attendance',
  'Live Attendance',
  {
    TEAM_LEADER: 'Who in your team is in the office, on site or on a break right now. Only people who have punched on this day are listed.',
    all: 'Who is in the office, on site or on a break right now. Only people who have punched on this day are listed.',
  },
  [
    part('Status tabs', either(vis('[role="tablist"]:not([aria-label="View"])'), dropdown('Show')), 'Show only one group: in office, on site, on break, checked out, late, or Needs a look. The number is how many people are in it. Empty groups are hidden.'),
    part('People or Map', vis('[role="tablist"][aria-label="View"]'), 'Switch from this list to a map of where people were last seen. Click Tour on the map to have it explained.'),
    part('Choose a day', grow(vis('input[aria-label="Day"]'), 180, 30), 'It opens on today. Use the arrows or the date to see an earlier day.'),
    part('Search', search('Search name or ID'), 'Find one person by name or employee ID.'),
    part('Department', dropdown('Department'), 'Show only one department. The number is how many of its people have punched.'),
    part('Punches from', dropdown('Punches from'), 'Show only people who punch in the CRM app, or only those who use the office biometric machine.'),
    part('Sort', dropdown('Sort by'), 'Put the latest punch first, or sort by name or status.'),
    part('Refresh', refreshButton, "Today's list updates by itself. Click here to load it right away."),
    part('Notices', at('live-notices'), 'A company holiday on this day, or app punches from employee IDs that are not in HRMS. Those punches are kept until the ID matches an employee.'),
    { ...part('People', list('People'), 'One row per person. Rest the mouse on a row for a quick preview, or click it for the full day: times, sessions, breaks and the place of the punch.'), phoneText: 'One card per person. Tap it for the full day: times, sessions, breaks and place. App punches arrive within a minute, machine punches every 15 minutes; final hours are settled overnight.' },
    part('Name and punch source', column('People', 'Employee'), 'The phone icon means the CRM app and the fingerprint means the machine. Green is punched in, blue punched out, orange late. A pencil means HR corrected the times.'),
    part('Status', column('People', 'Right now'), 'Where the person is at this moment and since when: in office, on site, on break or punched out.'),
    part('First in', column('People', 'First in'), 'The first punch of the day. Late means it was after the allowed time.'),
    part('Last out', column('People', 'Last out'), 'The latest punch-out of the day.'),
    part('Hours', column('People', 'Hours'), 'Time worked on this day so far.'),
    part('Needs a look', column('People', 'Needs a look'), 'Problems to check: punched away from the site, forgot to check out, a long break, or someone who has left but still punches.'),
    { ...part('Attendance settings', either(vis('button[aria-label^="Attendance settings for"]'), column('People', 'Employee')), { HR_ADMIN: SETTINGS_TEXT, SUPER_ADMIN: SETTINGS_TEXT }), phoneText: 'Tap a person to open their day. There you can set their office and whether their punches come from the app or the machine.' },
    part('How fresh the data is', at('foot-note'), 'App punches arrive within a minute, machine punches every 15 minutes. The final status and hours are settled overnight.'),
  ],
);

const LIVE_MAP = page(
  '/live-attendance/map',
  'Live map',
  'Where people were last seen today. Positions come live from the CRM app and are not stored in HRMS.',
  [
    part('Back to the list', vis('[role="tablist"][aria-label="View"]'), 'Switch between the list of people and this map.'),
    part('What to show', vis('[role="radiogroup"]'), 'Show people who use the CRM app, people who punched on the biometric machine, or both.'),
    part('How many in each status', at('map-states'), 'CRM app users by status: on site, in office, on break or not in yet. The same colours ring the photos on the map. People not in yet show in the list only when you search for them.'),
    part('Search', search('Search'), 'Find one person by name or employee ID.'),
    part('Refresh', btn('Refresh'), 'The map updates every minute. Click here to update it now.'),
    part('Map', () => at('map-area')()?.firstElementChild ?? null, 'Each pin shows the faces of the people at that place. Rest the mouse on the + number (or tap it) to see everyone there, and click a face to find that person in the list and see their punches. The buttons on the map switch between a clean map and the full street map, and the arrows button opens the map large. A faded photo is more than 30 minutes old. Machine punches have no location, so they show at the office.'),
    part('People on the map', at('map-list'), 'Everyone who punched today, grouped by site and numbered in the order they came in, with their in and last punch times. Pick a person to move the map to them.'),
    part('Places', at('map-sites'), 'One button for each place people are at. Pick one to see only its people in the list and make them stand out on the map. Pick it again to go back to everyone.'),
    part('Good to know', at('map-note'), 'How the positions work, and until what time machine punches count as being in the office.'),
  ],
  nav('/live-attendance'),
);

const LEAVE = page(
  '/leave',
  'Leave',
  {
    EMPLOYEE: 'Apply for leave, half day or work from home here, and follow your requests.',
    TEAM_LEADER: 'Leave requests from your team come here for your approval. Apply for your own leave in Employee View.',
    HR: 'All leave requests come here for the final HR approval.',
  },
  [
    part('Salary cut', at('leave-policy'), 'Days cut from your salary this year. A half day cuts 0.5 day, a leave cuts a full day, and work from home cuts nothing.'),
    part('Requests and calendar', at('leave-tabs'), 'Leave Requests is the list of requests. Leave Calendar shows leave, week offs and company holidays by month.'),
    part('Apply for leave', btn('Apply'), {
      EMPLOYEE: 'Click here, choose Half Day, Leave or Work From Home, pick the date or dates, write the reason and submit. Past dates cannot be chosen; holidays and week offs are not counted.',
    }),
    part('Filter by status', either(at('leave-status'), dropdown('Status')), {
      EMPLOYEE: 'Show only pending, approved, rejected or cancelled requests.',
      all: 'Show only one status. PENDING lists the requests still waiting for a decision.',
    }, 'leave:requests'),
    part('Requests', list('Leave requests'), {
      EMPLOYEE: 'Your requests with type, dates, days and reason. Click one for details. Use Cancel on a pending request or on an approved leave that has not started.',
      TEAM_LEADER: "Your team's requests with type, dates and reason. Click one for details. Use TL Approve or TL Reject on a pending one; after you approve, it goes to HR.",
      HR: 'Every request with type, dates and reason. Click one for details. Use HR Approve or HR Reject to give the final decision.',
    }, 'leave:requests'),
    part('Two approvals', at('leave-approval'), 'Each request needs two approvals: Team Lead first, then HR. These tags show where it stands and who decided.', 'leave:requests'),
    { ...pages('requests'), tab: 'leave:requests' },

    part('Change the month', at('leave-month'), 'Go to the previous or next month, or click Today to come back to this month.', 'leave:calendar'),
    part('What the colours mean', at('leave-legend'), 'The colours for today, approved leave, pending leave and week off.', 'leave:calendar'),
    part('Apply from the calendar', at('leave-select'), { EMPLOYEE: 'Click a coming date to select it, then a second date for a longer leave. Then click Apply Leave here.' }, 'leave:calendar'),
    part('Announce a holiday', at('leave-holiday'), { HR: 'Pick the date, type the holiday name and click Mark Holiday. Everyone sees it on the calendar. The × next to a holiday removes it.' }, 'leave:calendar'),
    part('Calendar', at('leave-grid'), {
      EMPLOYEE: 'Your approved and pending leave, your week off and company holidays, day by day.',
      TEAM_LEADER: 'Who in your team is away each day. Click a day with a number to see the names.',
      HR: 'Who is away each day, with week offs and holidays. Click a day with people on leave to see the names, or an empty day to mark a holiday.',
    }, 'leave:calendar'),
  ],
);

const OFFBOARDING = page(
  '/offboarding',
  'Offboarding & NOC',
  {
    EMPLOYEE: 'This page is used only if you decide to resign.',
    TEAM_LEADER: 'Resignations from your team members, and how far each exit has come.',
    HR: 'Resignations, terminations and exit clearance.',
  },
  [
    part('Requests by stage', either(at('off-stages'), dropdown('Stage')), 'Pending Approval is waiting for HR, In Notice is serving the notice period, Completed / Terminated has left, and Withdrawn was taken back.'),
    part('Submit a resignation', btn('Submit Resignation', 'Resign'), { EMPLOYEE: 'Click here only if you decide to resign. Choose the date and write the reason; HR then reviews it. Your last working day is 30 days after the resignation date.' }),
    part('Terminate an employee', btn('Terminate'), { HR: "Ends an employee's service straight away, without a notice period, and emails them. Use it with care." }),
    part('Records', list('Offboarding records'), {
      EMPLOYEE: 'Your resignation, once you submit one: its status, last working day and clearance. You can withdraw it while it is pending approval.',
      TEAM_LEADER: "Each card is one team member's exit: dates, days left, reason, handover notes and clearance. HR takes the decisions.",
      HR: 'Each card is one exit: dates, days left, reason and handover notes. The steps are: accept the resignation, clear assets, issue the experience letter, then complete.',
    }),
    part('Exit clearance', at('off-clearance'), {
      HR: 'Two things must be done before someone leaves: check that every asset is returned, and issue the experience letter. Each one shows Done or Pending.',
      all: 'Two things must be done before leaving: company assets returned and the experience letter issued. Each one shows Done or Pending.',
    }),
    part('Actions on a request', at('off-actions'), {
      HR: 'Accept a resignation, adjust the last working day for an early release, or withdraw the request. Complete Offboarding works once both clearances are done; the person can then download their letters for 7 more days.',
    }),
    part('Refresh', refreshButton, 'Loads the latest records.'),
    pages('records'),
  ],
);

const ASSETS = page(
  '/assets',
  'Assets',
  {
    EMPLOYEE: 'Company items given to you, such as a laptop, phone or SIM card.',
    TEAM_LEADER: 'Company items given to your team members.',
    HR: 'All company assets and who has them.',
  },
  [
    part('Your items', list('Assigned assets'), 'Each item with its tag, model, serial number, accessories, the date you got it and its status. If something is wrong or damaged, tell HR.'),
    part('Items by team member', at('asset-team'), 'One card per team member with how many items they have. Click a card to see the items and serial numbers.'),
    part('Search', search('Search asset tag'), 'Find an item by asset tag, brand, model, serial number or the employee who has it.'),
    part('Add an asset', btn('Add Asset', 'Add'), 'Add a laptop, mouse, keyboard, SIM card or other item to the inventory. It starts as unassigned, ready to hand out.'),
    part('Filter by status', either(at('asset-status'), dropdown('Status')), 'Show only items that are unassigned, assigned, returned, damaged or lost. The numbers show how many there are.'),
    part('Asset list', list('Assets'), 'Every item the company owns, one per row.'),
    part('Item and serial number', column('Assets', 'Asset & Serial'), 'The type, brand and model, and the serial number to check against the device.'),
    part('Included items', column('Assets', 'Included Items'), 'What goes with it: charger, mouse, keyboard or SIM card. All of it must come back when the item is returned.'),
    part('Who has it', column('Assets', 'Assigned To'), 'The employee who has the item, or Unassigned when it is in stock.'),
    part('Status', column('Assets', 'Status'), 'Unassigned, assigned, returned, damaged or lost.'),
    part('Row actions', column('Assets', 'Actions'), 'Assign gives a free item to an employee. Report opens the collection report. Status marks it returned, damaged or lost. The bin deletes the record.'),
    part('Refresh', refreshButton, 'Loads the latest list.'),
    pages('assets'),
  ],
);

const ID_CARD = page('/my-id-card', 'My ID Card', 'Your employee ID card, in two forms: digital and physical.', [
  part('Digital or physical', at('id-modes'), 'The digital card is for your phone. The physical card is the one you print.'),
  part('Photo notice', at('id-photo-notice'), 'Your card is using the photo from the biometric device. Ask HR to upload a proper one.'),
  part('Digital card', at('id-digital'), 'Your photo, name, job, employee ID, status and KYE. Show it on your phone when someone asks for your ID.', 'id:digital'),
  part('QR code', at('id-vcard'), 'Anyone who scans the QR code on the card gets your contact details on their phone. This is the information inside it.', 'id:digital'),
  part('Copy or print the digital card', at('id-actions'), 'Copy vCard copies your contact details. Print prints the digital card or saves it as a PDF.', 'id:digital'),
  part('Physical card', at('id-physical'), 'The front and back of the card. It prints in the real size, 54 × 85.6 mm.', 'id:physical'),
  part('Print the physical card', btn('Print Physical'), 'Prints both sides, or saves them as a PDF from the print window.', 'id:physical'),
  part('About the photo', at('id-photo'), 'Where the photo comes from. To change it, or to correct any other detail, ask HR.'),
  part('Refresh', refreshButton, 'Loads your card again after HR has updated your details.'),
]);

const PAYROLL = page('/payroll', 'Payroll', 'Monthly salary calculation and salary slips.', [
  part('Monthly totals', at('stats'), 'Number of employees, total gross salary, total loss of pay and deductions, and the net amount to pay.'),
  part('Find an employee', search('Search name, employee ID'), 'Find one payslip by name, employee ID or role.'),
  part('Month', at('pay-month'), 'Choose the month and year to work on.'),
  part('Status of the month', at('pay-status'), 'DRAFT can still change, LOCKED is final, and PAID means salaries are paid. Only a Super Admin can lock a month.'),
  part('Attendance changed', at('pay-outdated'), 'Attendance changed after this draft was made, so some payslips are out of date. Recalculate before locking.'),
  part('Actions', parent(btn('Recalculate', 'Generate', 'Mark', 'Release', 'Hide')), 'The button is the next step: generate or recalculate the draft, mark as paid, or release payslips to employees. The arrow opens the others, such as locking or downloading Excel.'),
  part('Payslips', list('Payslips'), 'One row per employee, worked out from attendance and leave.'),
  part('Gross', column('Payslips', 'Gross'), 'The full monthly salary before anything is cut.'),
  part('LOP days', column('Payslips', 'LOP Days'), 'Loss-of-pay days, with present days (P) and half days (H) below.'),
  part('LOP deduction', column('Payslips', 'LOP Ded.'), 'The amount cut for the loss-of-pay days.'),
  part('Professional tax', column('Payslips', 'Prof. Tax'), 'The state tax cut from the salary.'),
  part('Bonus', column('Payslips', 'Bonus'), 'Bonus or incentive added for this month.'),
  part('Other deductions', column('Payslips', 'Other Ded.'), 'Any other amount cut this month.'),
  part('Net pay', column('Payslips', 'Net Pay'), 'The amount the employee receives: gross plus bonus, minus all deductions.'),
  part('Portal', column('Payslips', 'Portal'), 'Released means the employee can see this payslip in Official Letters. Hidden means they cannot.'),
  part('Payslip and pencil', column('Payslips', 'Actions'), 'Payslip opens the slip to view, download or print. While the month is a draft, the pencil changes LOP days, bonus and other deductions.'),
  pages('payslips'),
]);

const DOCUMENTS = page('/official-letters', 'Official Letters', 'Documents the company has issued to you: salary slips and HR letters.', [
  part('Choose what to see', at('doc-tabs'), 'Show all documents, only salary slips, or only offer and HR letters. The numbers show how many you have.'),
  part('HR letters', at('doc-letter'), 'Your offer letter, experience letter and others, each with its reference number and status. Preview opens it; Download PDF saves it.', 'docs:all'),
  part('Salary slips', at('doc-slip'), 'One slip per month: gross pay, tax, loss-of-pay days and net pay. Preview opens it; Download Slip saves it. A slip appears after HR releases it.', 'docs:all'),
  part('Refresh', refreshButton, 'Checks for new documents.'),
]);

const RECRUITMENT = page(
  '/recruitment',
  'Recruitment',
  {
    TEAM_LEADER: 'Walk-in candidates assigned to you for interview.',
    all: 'Walk-in candidates, from their first visit to selection, and the interview calendar.',
  },
  [
    part('Two sections', at('rec-sections'), 'Interview Tracker is the calendar of interviews. Candidates is the list of people and the stage each one is at.'),
    part('Register a walk-in', parent(btn('Register')), 'Register a candidate yourself, or click the arrow and choose Walk-In QR so they fill the form on their own phone. In Candidates, the arrow menu also has Refresh.'),

    part('Move through the calendar', at('int-period'), 'Go to the previous or next period, come back to the current one, or jump to a date.', 'recruitment:INTERVIEWS'),
    part('Calendar views', at('int-views'), 'See interviews by month, week or day, or as a simple list.', 'recruitment:INTERVIEWS'),
    part('Schedule an interview', vis('button[title="Schedule interview"]'), 'Book an interview: choose the candidate, day and a free time between 9 am and 7 pm. Sundays are closed.', 'recruitment:INTERVIEWS'),
    part('Search interviews', search('Search name, role, phone'), 'Find an interview by candidate name, role or phone number.', 'recruitment:INTERVIEWS'),
    { ...part('Filter by status', either(at('int-status'), dropdown('Status')), 'Click one or more statuses, such as scheduled, arrived, selected or no-show. The colours are the same in the calendar.', 'recruitment:INTERVIEWS'), phoneText: 'Show only one status, such as scheduled, arrived, selected or no-show. The colours in the calendar show the same statuses.' },
    part('Filter by department', at('int-department'), 'Show only Sales or only Digital interviews.', 'recruitment:INTERVIEWS'),
    { ...part('Interview calendar', at('int-calendar'), 'Every interview on its day. Click a day to see all of them. Drag an upcoming interview to another day to reschedule it.', 'recruitment:INTERVIEWS'), phoneText: 'Each day shows its interviews as coloured dots; the colour is the interview status. Tap a day to see them, then tap one for details, to mark the candidate arrived or to reschedule.' },
    part('One interview', at('int-chip'), 'The colour is the interview status and the tag is the stage. Click it for details, to mark the candidate arrived or to reschedule.', 'recruitment:INTERVIEWS'),
    part('Refresh interviews', vis('button[title="Refresh"]'), 'Loads the latest interviews.', 'recruitment:INTERVIEWS'),

    part('Search candidates', search('Search candidate name'), 'Find a candidate by name, phone or role.', 'recruitment:PIPELINE'),
    part('Department', at('rec-department'), 'Show Digital, Sales or both.', 'recruitment:PIPELINE'),
    part('Stage', at('rec-stage'), 'Show only one stage. The numbers show how many candidates are in each.', 'recruitment:PIPELINE'),
    part('Visit date', at('rec-date'), "The page opens on today's walk-ins. Click All Time to see everyone, or pick a date.", 'recruitment:PIPELINE'),
    part('Board or list', at('rec-view'), 'Kanban shows one column per stage. List View shows one row per candidate.', 'recruitment:PIPELINE'),
    { ...part('Stages', either(at('rec-board'), dropdown('Stage')), 'Candidates move from left to right: walk-in registered, HR round, MR (management) round, then selected. Rejected candidates are in the last two columns.', 'recruitment:PIPELINE'), phoneText: 'Pick a stage to see its candidates: walk-in registered, HR round, MR (management) round, then selected. The rejected stages come last.' },
    part('Candidate card', vis('[data-candidate-id]'), {
      TEAM_LEADER: 'Role, experience and expected salary. Open it for full details. Evaluate MR records the result of your interview.',
      SUPER_ADMIN: 'Role, experience, Team Lead and expected salary. The button is the next step: verify and forward, evaluate the round, or issue the offer.',
      all: 'Role, experience, Team Lead and expected salary. The button is the next step: verify and forward, evaluate the HR round, or issue the offer.',
    }, 'recruitment:PIPELINE'),
    part('Candidate list', list('Candidates'), 'One row per candidate with role, visit date and status. Click a row for full details; the button on the right is the next step.', 'recruitment:PIPELINE'),
    part('Refresh', refreshButton, 'Loads the latest candidates.', 'recruitment:PIPELINE'),
    { ...pages('candidates'), tab: 'recruitment:PIPELINE' },
  ],
);

const LETTERS = page('/letters', 'Release Letters', 'Offer, experience and relieving letters issued by HR.', [
  part('Search', search('Search by recipient'), 'Find a letter by name, email, reference number or role.'),
  part('Issue a letter', btn('Issue'), 'Click here, choose the person and the letter type, fill in the details, check the preview and release it. You can then email it.'),
  part('Filters', at('letter-filters'), 'Show only one type of letter, or only issued or revoked ones.'),
  part('Letters', list('Official letters'), 'One row per person. If someone has more than one letter, click the row to see them all.'),
  part('Reference number', column('Official letters', 'Ref Number'), 'The unique number printed on the letter.'),
  part('Job', column('Official letters', 'Designation'), 'The designation and department written in the letter.'),
  part('Salary offered', column('Official letters', 'Gross CTC'), 'Yearly and monthly salary, for offer letters only.'),
  part('Issue date', column('Official letters', 'Issue Date'), 'The day the letter was issued.'),
  part('Status', column('Official letters', 'Status'), 'Issued is valid. Revoked means HR cancelled the letter.'),
  part('Row actions', column('Official letters', 'Actions'), "Email sends the letter. For an offer, then record the candidate's answer with Accept or Reject; once accepted, Add to Employee creates the profile. View & Download opens the PDF."),
  part('Refresh', refreshButton, 'Loads the latest letters.'),
  pages('letters'),
]);

const SETTINGS = page('/settings', 'Settings & Roles', 'Company set-up: user accounts, what each role may do, departments, teams, designations and shifts.', [
  part('Settings sections', either(at('set-tabs'), dropdown('Settings section')), 'Each tab holds one part of the set-up. The next steps open them one by one.'),
  part('Refresh', refreshButton, 'Loads the latest settings.'),
  part('Find a user', search('Search user'), 'Search by name, email or employee ID.', 'settings:users'),
  part('Users', list('Users'), 'Everyone who can sign in. A change in a row is saved as soon as you choose it.', 'settings:users'),
  part('Role', column('Users', 'Role Assignment'), 'The role decides which pages and actions this person has. You cannot change your own.', 'settings:users'),
  part('Team', column('Users', 'Team'), 'The team the person belongs to. Their leave goes to the Team Lead of this team.', 'settings:users'),
  part('Account status', column('Users', 'Status'), 'Active, on notice, inactive or archived.', 'settings:users'),
  { ...pages('users'), tab: 'settings:users' },
  part('Roles', at('set-roles'), 'Every role, with its number of permissions and users. Click a role to see what it may do, or New Role to create one.', 'settings:rbac'),
  part('Permissions', at('set-permissions'), 'Tick what the chosen role may do, then click Save Permissions. It applies to everyone with that role. Super Admin always has every permission.', 'settings:rbac'),
  part('Departments', at('set-departments'), 'Type a name and click Add to create a department. The bin deletes one.', 'settings:org'),
  part('Teams', at('set-teams'), 'Create and delete teams in the same way. Each one shows how many members it has.', 'settings:org'),
  part('Designations', at('set-designations'), 'Job titles used in profiles. Enter the title, choose its department and click Add Designation.', 'settings:designations'),
  part('Add a shift', at('set-shift-form'), 'Set the start and end time and the grace minutes. A first punch after the start time plus grace is a late mark.', 'settings:shifts'),
  part('Shifts', at('set-shifts'), 'Every shift with its timing, grace period and the hours for a full and half day. Set Default makes it the normal shift.', 'settings:shifts'),
]);

const AUDIT = page('/audit-logs', 'Audit Logs', 'A record of every important action in the portal: who did it, when, and what changed.', [
  part('Sections', either(vis('[role="tablist"][aria-label="Log sections"]'), at('audit-section')), 'Show only one part of the portal, such as attendance or leave. All shows everything together.'),
  part('Person', search('Name, email or employee ID'), 'Show only entries about one person.'),
  part('Action', at('audit-action'), 'Show only one kind of action.'),
  part('Dates', at('audit-from'), 'Choose the From date here and the To date next to it to see only that period.'),
  part('Routine events', at('audit-routine'), 'Tick this to include punches, sign-ins and automatic events. They are hidden at first because there are so many.'),
  part('Clear filters', btn('Clear filters'), 'Removes every filter.'),
  part('Refresh', refreshButton, 'Loads the newest entries.'),
  part('Activity list', list('Audit log entries'), 'Newest first. Click a row to see everything about it, including the values before and after the change.'),
  part('Done by', column('Audit log entries', 'Done By'), 'The person who did it, or the system for automatic events.'),
  part('Action and module', column('Audit log entries', 'Action'), 'What was done. The module next to it is the part of the portal where it happened.'),
  part('Affected person', column('Audit log entries', 'Affected Person'), 'The employee whose record was changed, if there is one.'),
  pages('entries'),
]);

/** Every page except the dashboard, which is in tourSteps.ts. */
export const PAGE_STEPS: TourStep[] = [
  ...EMPLOYEES,
  ...PROFILE,
  ...ATTENDANCE,
  ...LIVE,
  ...LIVE_MAP,
  ...LEAVE,
  ...OFFBOARDING,
  ...ASSETS,
  ...ID_CARD,
  ...PAYROLL,
  ...DOCUMENTS,
  ...RECRUITMENT,
  ...LETTERS,
  ...SETTINGS,
  ...AUDIT,
];
