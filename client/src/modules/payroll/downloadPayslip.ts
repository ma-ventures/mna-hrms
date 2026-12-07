import logoImg from '../../assets/malogo.png';
import type { OfficialLetterItem, PayslipItem } from './types';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function formatNum(amount: number) {
  return new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 0,
  }).format(amount);
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function resolveLogoDataUrl(): Promise<string> {
  if (logoImg.startsWith('data:')) return logoImg;
  try {
    const res = await fetch(logoImg);
    const blob = await res.blob();
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : logoImg);
      reader.readAsDataURL(blob);
    });
  } catch {
    return logoImg;
  }
}

/** Builds the official Mark Anthony Ventures Salary Slip HTML document. */
export function buildPayslipHtml(slip: PayslipItem, logoSrc: string = logoImg): string {
  const monthYear = `${MONTHS[slip.month - 1]} ${slip.year}`;
  const designation = slip.user.employee?.jobTitle ?? slip.user.role;
  const totalEarnings = slip.monthlyGross + slip.bonus;
  const totalDeductions = slip.professionalTax + slip.lopDeduction + slip.otherDeductions;
  const leaveDeductionDisplay =
    slip.lopDays > 0
      ? `${formatNum(slip.lopDeduction)} (${slip.lopDays}d)`
      : formatNum(slip.lopDeduction);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Salary Slip - ${escapeHtml(slip.user.employeeId)} - ${escapeHtml(monthYear)}</title>
<style>
  /* Same letterhead as the offer letter (LetterDocument.tsx): tan strip, charcoal
     logo box, light brand title, faint logo watermark, tan address bar. */
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #e8e8e8; }
  body { font-family: Arial, Helvetica, sans-serif; color: #1a1a1a; }
  .page {
    position: relative; width: 794px; min-height: 1122px; margin: 24px auto;
    background: #fff; overflow: hidden; border: 1px solid #e5e7eb;
    box-shadow: 0 2px 12px rgba(0,0,0,.25);
    display: flex; flex-direction: column;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .strip { height: 12px; background: #c48f5a; flex: none; }

  .letterhead { padding: 24px 44px 14px; flex: none; }
  .lh-row { display: flex; align-items: center; gap: 24px; }
  .lh-logo { width: 112px; height: 86px; background: #232528; padding: 10px; flex: none;
    display: flex; flex-direction: column; align-items: center; justify-content: center; }
  .lh-logo img { width: 44px; height: 44px; object-fit: contain; display: block; }
  .lh-logo span { font-size: 7px; letter-spacing: .2em; color: #d4b483; text-transform: uppercase;
    margin-top: 5px; font-weight: 500; }
  .lh-text { flex: 1; text-align: center; padding-right: 48px; }
  .lh-name { font-size: 30px; font-weight: 300; letter-spacing: .08em; color: #2b2d30;
    line-height: 1.15; text-transform: uppercase; }
  .lh-tag { font-size: 13px; letter-spacing: .04em; color: #3f4246; margin-top: 4px; text-transform: uppercase; }
  .lh-about { margin-top: 14px; text-align: center; font-size: 9.5px; line-height: 1.45; color: #4b5563; }

  .watermark { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center;
    justify-content: center; opacity: .08; pointer-events: none; z-index: 0; }
  .watermark img { width: 260px; height: 260px; object-fit: contain; }
  .watermark span { font-size: 36px; letter-spacing: .28em; color: #d4b483; font-weight: 500; margin-top: 8px; }

  .content { position: relative; z-index: 1; flex: 1; padding: 26px 56px 32px; font-size: 13px; line-height: 1.5; }
  h1 { margin: 0 0 22px; text-align: center; font-size: 14px; font-weight: 700; color: #111827;
    text-transform: uppercase; text-decoration: underline; text-underline-offset: 3px; }

  table { border-collapse: collapse; width: 100%; table-layout: fixed; font-size: 12.5px; margin: 0; }
  td { border: 1px solid #d1d5db; padding: 8px 10px; vertical-align: middle; color: #1f2937; }
  td.lab { background: #f9fafb; font-weight: 700; color: #111827; }
  td.hd, td.tot { background: #232528; color: #d4b483; font-weight: 700; border-color: #232528; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  .spacer { height: 22px; }

  .sig-top { margin: 30px 0 12px; font-size: 12.5px; font-weight: 700; color: #111827; }
  .stamp { margin: 8px 0 14px 4px; }
  .stamp svg { display: block; transform: rotate(-6deg); }
  .sig-name { margin: 0; font-size: 12.5px; color: #111827; }
  .sig-title { margin: 8px 0 0; font-size: 12.5px; color: #1f2937; }

  .footer { flex: none; position: relative; z-index: 1; background: #c48f5a; color: #fff; text-align: center;
    padding: 14px 24px; font-size: 11.5px; line-height: 1.5; }

  @media print {
    html, body { background: #fff; }
    .page { margin: 0; box-shadow: none; border: 0; }
  }
  @media screen and (max-width: 830px) { .page { zoom: .6; } }
</style>
</head>
<body>
<div class="page">
  <div class="watermark">
    <img src="${logoSrc}" alt="">
    <span>VENTURES</span>
  </div>

  <div class="strip"></div>
  <div class="letterhead">
    <div class="lh-row">
      <div class="lh-logo">
        <img src="${logoSrc}" alt="Mark Anthony">
        <span>MARK ANTHONY</span>
      </div>
      <div class="lh-text">
        <div class="lh-name">MARK ANTHONY</div>
        <div class="lh-tag">&ldquo;WE ARE THE DIFFERENCE&rdquo;</div>
      </div>
    </div>
    <div class="lh-about">
      <div>Built with the ideology of being number 1. An organization that thrives around sales and success. Mark Anthony is a brand</div>
      <div>that is growing in the real estate space at a unprecedented speed, proving to competition and builders that,</div>
      <div style="margin-top:2px">&ldquo;WE ARE THE DIFFERENCE&rdquo;</div>
    </div>
  </div>

  <div class="content">
    <h1>Salary Slip</h1>
    <table>
      <colgroup><col style="width:36%"><col></colgroup>
      <tr><td class="lab">Employee ID</td><td>${escapeHtml(slip.user.employeeId)}</td></tr>
      <tr><td class="lab">Employee Name</td><td>${escapeHtml(slip.user.name)}</td></tr>
      <tr><td class="lab">Designation</td><td>${escapeHtml(designation)}</td></tr>
      <tr><td class="lab">Branch</td><td>Bangalore</td></tr>
      <tr><td class="lab">Month &amp; Year</td><td>${escapeHtml(monthYear)}</td></tr>
    </table>
    <div class="spacer"></div>
    <table>
      <colgroup><col style="width:32%"><col style="width:18%"><col style="width:32%"><col style="width:18%"></colgroup>
      <tr><td class="hd" colspan="2">Earnings</td><td class="hd" colspan="2">Deductions</td></tr>
      <tr><td>Basic Pay</td><td class="num">${formatNum(slip.monthlyGross)}</td><td>Professional Tax</td><td class="num">${formatNum(slip.professionalTax)}</td></tr>
      <tr><td>Other Allowance</td><td class="num">${formatNum(slip.bonus)}</td><td>Leave Taken</td><td class="num">${leaveDeductionDisplay}</td></tr>
      <tr><td>Conveyance Allowance</td><td class="num">-</td><td>Total Deduction</td><td class="num">${formatNum(totalDeductions)}</td></tr>
      <tr><td class="tot">Total Earnings</td><td class="tot num">${formatNum(totalEarnings)}</td><td class="tot">Net Salary</td><td class="tot num">${formatNum(slip.netPay)}</td></tr>
    </table>
    <p class="sig-top">For M &amp; A Ventures</p>
    <!-- Same company stamp as the offer letter (LetterDocument.tsx) -->
    <div class="stamp">
      <svg width="116" height="116" viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <path id="stampTopArc" d="M 22,60 A 38,38 0 1,1 98,60" />
          <path id="stampBottomArc" d="M 22,64 A 38,38 0 0,0 98,64" />
        </defs>
        <circle cx="60" cy="60" r="52" fill="none" stroke="#1d4ed8" stroke-width="2.2" />
        <circle cx="60" cy="60" r="48" fill="none" stroke="#1d4ed8" stroke-width="0.9" />
        <circle cx="60" cy="60" r="31" fill="none" stroke="#1d4ed8" stroke-width="1.2" />
        <text fill="#1d4ed8" font-size="10.2" font-weight="700" letter-spacing="1.1" font-family="Arial, Helvetica, sans-serif">
          <textPath href="#stampTopArc" startOffset="50%" text-anchor="middle">M &amp; A VENTURES</textPath>
        </text>
        <text fill="#1d4ed8" font-size="9.8" font-weight="700" letter-spacing="1.6" font-family="Arial, Helvetica, sans-serif">
          <textPath href="#stampBottomArc" startOffset="50%" text-anchor="middle">BANGALORE</textPath>
        </text>
        <circle cx="20" cy="60" r="1.5" fill="#1d4ed8" />
        <circle cx="100" cy="60" r="1.5" fill="#1d4ed8" />
        <text x="60" y="64" text-anchor="middle" fill="#1e40af" font-size="12.5" font-style="italic" font-family="Georgia, 'Times New Roman', serif">ShilpaKumari</text>
      </svg>
    </div>
    <p class="sig-name">Shilpa Kumari.P</p>
    <p class="sig-title">Head of Human Resource /Finance</p>
  </div>

  <div class="footer">
    <div>Address : Espey center, 297, 3rd floor, amar jyothi layout, opp suvitas hospital,Domlur</div>
    <div>Bangalore: 560071&nbsp;&nbsp;Karnataka</div>
    <div>Website: Mark-anthony.in</div>
  </div>
</div>
</body>
</html>`;
}

/** Triggers a one-click download of the official Mark Anthony Ventures Salary Slip. */
export async function downloadPayslipFile(slip: PayslipItem) {
  const logoDataUrl = await resolveLogoDataUrl();
  const html = buildPayslipHtml(slip, logoDataUrl);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `Salary_Slip_${slip.user.employeeId}_${MONTHS[slip.month - 1]}_${slip.year}.html`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** Builds an official Mark Anthony Ventures Offer / HR Letter HTML document. */
export function buildOfficialLetterHtml(
  letter: OfficialLetterItem,
  logoSrc: string = logoImg,
): string {
  const titleLabel = letter.letterType.replace(/_/g, ' ');
  const issuedDate = new Date(letter.createdAt).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  const joiningStr = letter.joiningDate
    ? new Date(letter.joiningDate).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
      })
    : 'To be confirmed';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(titleLabel)} - ${escapeHtml(letter.refNumber)}</title>
<style>
  @page { size: 8.5in 11in; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #e8e8e8; }
  body { font-family: Arial, Helvetica, sans-serif; color: #000; }
  .page {
    position: relative; width: 8.5in; height: 11in; margin: 24px auto;
    background: #fff; overflow: hidden; box-shadow: 0 2px 12px rgba(0,0,0,.25);
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .band-top { position: absolute; left: 0; right: 0; top: 0; height: .375in; background: #FFD584; }
  .letterhead { position: absolute; left: .85in; right: .85in; top: .375in; height: 1.2in;
    display: flex; align-items: center; padding-top: .1in; }
  .letterhead img { width: .94in; height: .94in; object-fit: contain; display: block; flex: none; }
  .lh-text { flex: 1; text-align: center; padding-right: .94in; }
  .lh-name { font-size: 25pt; line-height: 1.15; margin: 0 0 5px; font-weight: 400; }
  .lh-tag  { font-size: 10.5pt; margin: 0 0 5px; }
  .lh-sub  { font-size: 8pt; font-weight: 700; margin: 0; }
  .watermark { position: absolute; left: 2.15in; top: 3.4in; width: 4.2in; height: 4.2in;
    object-fit: contain; opacity: .16; z-index: 0; pointer-events: none; filter: sepia(1) saturate(2) hue-rotate(5deg); }
  .content { position: absolute; z-index: 1; left: .85in; right: .85in; top: 1.7in; font-size: 10.5pt; line-height: 1.45; }
  h1 { margin: 0 0 16pt; text-align: center; font-size: 13pt; font-weight: 700;
       text-transform: uppercase; text-decoration: underline; }
  .meta-row { display: flex; justify-content: space-between; margin-bottom: 14pt; font-size: 10pt; font-weight: 700; }
  table { border-collapse: collapse; width: 100%; margin: 14pt 0; font-size: 10pt; }
  td { border: 1px solid #000; padding: 6pt 8pt; background: #fff; }
  td.lab { background: #FFD584; font-weight: 700; width: 35%; }
  .sigs { display: flex; justify-content: space-between; margin-top: 42pt; }
  .sig-name { font-weight: 700; margin: 0 0 2pt; }
  .sig-title { margin: 0; font-size: 9.5pt; }
  .band-bottom { position: absolute; left: -.1in; right: -.1in; top: 9.5in; height: 1.6in; background: #FFD584; z-index: 0; }
  .footer { position: absolute; z-index: 1; left: 0; right: 0; top: 9.7in; text-align: center; line-height: 1.38; }
  .footer .f1 { font-size: 12pt; font-weight: 700; letter-spacing: .4pt; }
  .footer .f2 { font-size: 11pt; letter-spacing: .15pt; }
  @media print { html, body { background: #fff; } .page { margin: 0; box-shadow: none; } }
  @media screen and (max-width: 8.8in) { .page { zoom: .6; } }
</style>
</head>
<body>
<div class="page">
  <div class="band-top"></div>
  <div class="letterhead">
    <img src="${logoSrc}" alt="Mark Anthony Ventures logo">
    <div class="lh-text">
      <p class="lh-name">MARK ANTHONY</p>
      <p class="lh-tag">&quot;WE ARE THE DIFFERENCE&quot;</p>
      <p class="lh-sub">M A R K &nbsp; A N T H O N Y &nbsp; V E N T U R E S</p>
    </div>
  </div>
  <img class="watermark" src="${logoSrc}" alt="">
  <div class="content">
    <h1>${escapeHtml(titleLabel)}</h1>
    <div class="meta-row">
      <span>Ref: ${escapeHtml(letter.refNumber)}</span>
      <span>Date: ${escapeHtml(issuedDate)}</span>
    </div>
    <p>Dear <strong>${escapeHtml(letter.recipientName)}</strong>,</p>
    <p>
      We are pleased to issue this <strong>${escapeHtml(titleLabel)}</strong> with Mark Anthony Ventures
      for the position of <strong>${escapeHtml(letter.designation)}</strong> in the
      <strong>${escapeHtml(letter.department)}</strong> department.
    </p>
    <table>
      <tr><td class="lab">Designation</td><td>${escapeHtml(letter.designation)}</td></tr>
      <tr><td class="lab">Department</td><td>${escapeHtml(letter.department)}</td></tr>
      <tr><td class="lab">Work Location</td><td>${escapeHtml(letter.workLocation ?? 'Bangalore, Karnataka')}</td></tr>
      <tr><td class="lab">Joining Date</td><td>${escapeHtml(joiningStr)}</td></tr>
      ${letter.monthlyGross != null ? `<tr><td class="lab">In-Hand Monthly Salary</td><td>INR ${formatNum(letter.monthlyGross)}</td></tr>` : ''}
      ${letter.annualGrossCtc != null ? `<tr><td class="lab">Annual Compensation</td><td>INR ${formatNum(letter.annualGrossCtc)}</td></tr>` : ''}
      ${letter.probationMonths != null ? `<tr><td class="lab">Probation Period</td><td>${letter.probationMonths} Month(s)</td></tr>` : ''}
    </table>
    ${letter.customNotes ? `<p>${escapeHtml(letter.customNotes)}</p>` : ''}
    <div class="sigs">
      <div>
        <p class="sig-name">${escapeHtml(letter.ceoName)}</p>
        <p class="sig-title">${escapeHtml(letter.ceoTitle)}</p>
      </div>
      <div>
        <p class="sig-name">${escapeHtml(letter.headOfHrName)}</p>
        <p class="sig-title">${escapeHtml(letter.headOfHrTitle)}</p>
      </div>
    </div>
  </div>
  <div class="band-bottom"></div>
  <div class="footer">
    <div class="f1">MARK ANTHONY VENTURES</div>
    <div class="f2">5th Floor, Oxford House, Rustam Bagh Main Rd,</div>
    <div class="f2">Murugeshpalya, Bengaluru, Karnataka 560017</div>
    <div class="f2">Website&nbsp; markanthony.in</div>
  </div>
</div>
</body>
</html>`;
}

/** Triggers a one-click download of an Official Letter HTML file. */
export async function downloadOfficialLetterFile(letter: OfficialLetterItem) {
  const logoDataUrl = await resolveLogoDataUrl();
  const html = buildOfficialLetterHtml(letter, logoDataUrl);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${letter.letterType}_${letter.refNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.html`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
