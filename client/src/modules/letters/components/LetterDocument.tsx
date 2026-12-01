import type { OfficialLetter } from '../types';

interface LetterDocumentProps {
  letter: Partial<OfficialLetter>;
  showWatermark?: boolean;
  id?: string;
}

function formatDateDDMMYYYY(dateInput?: string | Date | null, sep = '-'): string {
  const d = dateInput ? new Date(dateInput) : new Date();
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    return `${dd}${sep}${mm}${sep}${yyyy}`;
  }
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}${sep}${mm}${sep}${yyyy}`;
}

function getPronouns(gender?: string) {
  const g = (gender || 'MR').toUpperCase();
  if (g === 'MS' || g === 'MRS' || g === 'FEMALE') {
    return { prefix: 'Ms.', subj: 'she', obj: 'her', poss: 'her' };
  }
  return { prefix: 'Mr.', subj: 'he', obj: 'him', poss: 'his' };
}

export function LetterDocument({
  letter,
  showWatermark = false,
  id = 'printable-letterhead',
}: LetterDocumentProps) {
  const issueDateFormatted = formatDateDDMMYYYY(letter.createdAt, '-');
  const joiningDateFormatted = formatDateDDMMYYYY(letter.joiningDate, '-');
  const issueDateSlash = formatDateDDMMYYYY(letter.createdAt, '/');
  const joiningDateSlash = formatDateDDMMYYYY(letter.joiningDate, '/');
  const relievingDateSlash = formatDateDDMMYYYY(letter.relievingDate, '/');

  const isOffer = letter.letterType === 'OFFER_LETTER' || !letter.letterType;
  const isExperience = letter.letterType === 'EXPERIENCE_LETTER';
  const isRelieving = letter.letterType === 'RELIEVING_LETTER';

  const pronouns = getPronouns(letter.recipientGender);
  const empIdDisplay = letter.employeeCode?.trim() || 'MNA000';

  const hrName = letter.headOfHrName || 'Shilpa Kumari.P';
  const hrTitle =
    letter.headOfHrTitle === 'Head of Finance and Human Resources' || !letter.headOfHrTitle
      ? 'Head of Human Resource /Finance'
      : letter.headOfHrTitle;

  return (
    <div
      id={id}
      className="relative mx-auto shadow-lg font-sans print:shadow-none print:max-w-full print:m-0 flex flex-col justify-between overflow-hidden"
      style={{
        width: '100%',
        maxWidth: '794px',
        minHeight: '1122px',
        backgroundColor: '#ffffff',
        color: '#1a1a1a',
        border: '1px solid #e5e7eb',
      }}
    >
      {/* Subtle Watermark */}
      {(showWatermark || isExperience || isOffer || isRelieving) && (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none select-none"
          style={{ opacity: 0.08 }}
        >
          <div className="flex flex-col items-center">
            <img
              src="/malogo.png"
              alt=""
              style={{ width: '260px', height: '260px', objectFit: 'contain' }}
            />
            <span
              style={{
                fontSize: '36px',
                letterSpacing: '0.28em',
                color: '#d4b483',
                fontWeight: 500,
                marginTop: '8px',
              }}
            >
              VENTURES
            </span>
          </div>
        </div>
      )}

      {/* TOP + BODY WRAPPER */}
      <div className="flex-1 flex flex-col">
        {/* Top Warm Tan Accent Strip (Matching Bottom Address Bar) */}
        <div style={{ height: '12px', backgroundColor: '#c48f5a', width: '100%' }} />

        {/* ====================================================
            1. CORPORATE LETTERHEAD HEADER (White Background)
            ==================================================== */}
        <div
          style={{
            backgroundColor: '#ffffff',
            padding: '24px 44px 14px 44px',
          }}
        >
          <div className="flex items-center gap-6">
            {/* Left Dark Charcoal Square Logo Box */}
            <div
              className="flex flex-col items-center justify-center shrink-0"
              style={{
                width: '112px',
                height: '86px',
                backgroundColor: '#232528',
                padding: '10px',
              }}
            >
              <img
                src="/malogo.png"
                alt="Mark Anthony"
                style={{ width: '44px', height: '44px', objectFit: 'contain' }}
              />
              <span
                style={{
                  fontSize: '7px',
                  letterSpacing: '0.2em',
                  color: '#d4b483',
                  textTransform: 'uppercase',
                  marginTop: '5px',
                  fontWeight: 500,
                }}
              >
                MARK ANTHONY
              </span>
            </div>

            {/* Center/Right Brand Title */}
            <div className="flex-1 text-center pr-12">
              <div
                style={{
                  fontSize: '30px',
                  fontWeight: 300,
                  letterSpacing: '0.08em',
                  color: '#2b2d30',
                  lineHeight: 1.15,
                  textTransform: 'uppercase',
                }}
              >
                MARK ANTHONY
              </div>
              <div
                style={{
                  fontSize: '13px',
                  fontWeight: 400,
                  letterSpacing: '0.04em',
                  color: '#3f4246',
                  marginTop: '4px',
                  textTransform: 'uppercase',
                }}
              >
                &ldquo;WE ARE THE DIFFERENCE&rdquo;
              </div>
            </div>
          </div>

          {/* 3-Line Centered Tagline */}
          <div
            className="text-center"
            style={{
              marginTop: '14px',
              fontSize: '9.5px',
              lineHeight: 1.45,
              color: '#4b5563',
            }}
          >
            <div>
              Built with the ideology of being number 1. An organization that thrives around sales
              and success. Mark Anthony is a brand
            </div>
            <div>
              that is growing in the real estate space at a unprecedented speed, proving to
              competition and builders that,
            </div>
            <div style={{ marginTop: '2px' }}>&ldquo;WE ARE THE DIFFERENCE&rdquo;</div>
          </div>
        </div>

        {/* ====================================================
            2. MAIN LETTER CONTENT
            ==================================================== */}
        <div style={{ padding: isOffer ? '18px 52px 18px 52px' : '26px 56px 32px 56px', fontSize: '13px', lineHeight: 1.65 }}>
          {/* Centered Document Title */}
          <div
            className="text-center"
            style={{
              fontSize: '14px',
              fontWeight: 700,
              color: '#111827',
              marginBottom: isExperience || isRelieving ? '22px' : '18px',
              textDecoration: isExperience || isRelieving ? 'underline' : 'none',
              textUnderlineOffset: '3px',
            }}
          >
            {isOffer
              ? 'Letter Of Intent'
              : isRelieving
                ? 'RELIEVING LETTER'
                : 'TO WHOMSOEVER IT MAY CONCERN'}
          </div>

          {isOffer && (
            <>
              {/* Reference Number & Issue Date */}
              <div
                className="flex items-center justify-between gap-4"
                style={{
                  fontSize: '12px',
                  color: '#1f2937',
                  marginBottom: '18px',
                  paddingBottom: '8px',
                  borderBottom: '1px solid #e5e7eb',
                }}
              >
                <div>
                  <strong style={{ fontWeight: 700, color: '#111827' }}>Ref No:</strong>{' '}
                  <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>
                    {letter.refNumber || 'OL/2026/001'}
                  </span>
                </div>
                <div>
                  <strong style={{ fontWeight: 700, color: '#111827' }}>Issue Date:</strong>{' '}
                  {issueDateFormatted}
                </div>
              </div>

              {/* Salutation */}
              <div style={{ marginBottom: '12px', fontSize: '13px', color: '#111827' }}>
                Dear <strong style={{ fontWeight: 700 }}>{letter.recipientName || 'Candidate Name'}</strong>,
              </div>

              <div style={{ color: '#1f2937', fontSize: '12.5px', lineHeight: 1.55 }}>
                <p style={{ marginBottom: '12px' }}>
                  Congratulations! Further to your interview and discussions with us,{' '}
                  <strong style={{ fontWeight: 700, color: '#111827' }}>Mark Anthony Ventures</strong>{' '}
                  is pleased to offer you employment on the following terms and conditions:
                </p>

                {/* Role, Joining, Work Schedule & Compensation Summary Table */}
                <table
                  style={{
                    width: '100%',
                    borderCollapse: 'collapse',
                    marginBottom: '14px',
                    fontSize: '12px',
                  }}
                >
                  <tbody>
                    <tr>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb', width: '36%' }}>
                        Designation &amp; Department
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb' }}>
                        {letter.designation || 'Designation'} &bull; {letter.department || 'Department'}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                        Work Location &amp; Reporting Manager
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb' }}>
                        {letter.workLocation || 'Bangalore, Karnataka'} &bull; Reporting to:{' '}
                        {letter.reportingManager || 'Department Head / Team Lead'}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                        Date of Joining (DOJ)
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700 }}>
                        {joiningDateFormatted}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                        Probation &amp; Notice Period
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb' }}>
                        {letter.probationMonths ?? 3} Months Probation &bull; Notice:{' '}
                        {letter.noticePeriodProbation || '15 days'} (during probation) /{' '}
                        {letter.noticePeriodConfirmed || '30 days'} (after confirmation)
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                        Work Schedule &amp; Weekly Off
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb' }}>
                        9 hours/day flexible completion rule &bull; Weekly Off:{' '}
                        <strong>
                          {(letter.department || '').toLowerCase().includes('sales')
                            ? 'Monday'
                            : 'Sunday'}
                        </strong>
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                        Monthly Fixed Salary (Gross)
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700 }}>
                        &#8377;{Number(letter.monthlyGross || 0).toLocaleString('en-IN')} / month (Annual Gross: &#8377;{Number(letter.annualGrossCtc || 0).toLocaleString('en-IN')}) &bull; Payout: {letter.salaryPayoutDate || '7th of every month'}
                      </td>
                    </tr>
                  </tbody>
                </table>

                {/* Department-Specific Clauses */}
                <div style={{ marginBottom: '12px' }}>
                  <div style={{ fontWeight: 700, color: '#111827', marginBottom: '4px', fontSize: '12px' }}>
                    {(letter.department || '').toLowerCase().includes('sales')
                      ? 'Sales Department Terms & Confidentiality:'
                      : 'Digital Department IP & Confidentiality:'}
                  </div>
                  {(letter.department || '').toLowerCase().includes('sales') ? (
                    <ul style={{ paddingLeft: '18px', margin: 0, listStyleType: 'disc' }}>
                      <li style={{ marginBottom: '4px' }}>
                        <strong>Field &amp; Site-Visit Requirement:</strong> Your role requires active field travel, property/site visits, and client meetings as per business needs.
                      </li>
                      <li style={{ marginBottom: '4px' }}>
                        <strong>Client Data Confidentiality:</strong> All CRM leads, client contact details, pricing sheets, and builder agreements are strictly confidential company property.
                      </li>
                      <li>
                        <strong>Non-Solicitation:</strong> During employment and for 12 months after separation, you shall not poach, solicit, or divert any company leads, clients, or builder contacts.
                      </li>
                    </ul>
                  ) : (
                    <ul style={{ paddingLeft: '18px', margin: 0, listStyleType: 'disc' }}>
                      <li style={{ marginBottom: '4px' }}>
                        <strong>Intellectual Property (IP) Ownership:</strong> All source code, software, ad creatives, designs, copy, and marketing campaigns created during your employment belong exclusively to Mark Anthony Ventures.
                      </li>
                      <li>
                        <strong>Strict Non-Disclosure (NDA):</strong> You shall maintain strict confidentiality over all proprietary systems, ad accounts, analytics, client lists, and internal strategies during and after your tenure.
                      </li>
                    </ul>
                  )}
                </div>

                <p style={{ marginBottom: '8px' }}>
                  Looking forward to welcoming you on board! Please sign and accept this offer to confirm your joining.
                </p>
              </div>
            </>
          )}

          {isExperience && (
            <>
              {/* Ref No, Date & EMP. ID. */}
              <div
                className="flex items-start justify-between gap-4"
                style={{
                  fontSize: '12.5px',
                  color: '#111827',
                  marginBottom: '22px',
                  lineHeight: 1.5,
                  paddingBottom: '8px',
                  borderBottom: '1px solid #e5e7eb',
                }}
              >
                <div>
                  <strong style={{ fontWeight: 700 }}>Ref No:</strong>{' '}
                  <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>
                    {letter.refNumber || 'MAV/HR/EL/2026/0001'}
                  </span>
                </div>
                <div className="text-right">
                  <div>
                    <strong style={{ fontWeight: 700 }}>Date:</strong> {issueDateSlash}
                  </div>
                  <div>
                    <strong style={{ fontWeight: 700 }}>EMP. ID.:</strong> {empIdDisplay}
                  </div>
                </div>
              </div>

              <div style={{ color: '#111827', fontSize: '13px', lineHeight: 1.65 }}>
                <p style={{ marginBottom: '14px' }}>
                  This is to certify that{' '}
                  <strong style={{ fontWeight: 700 }}>
                    {pronouns.prefix} {letter.recipientName || 'Employee Name'}
                  </strong>{' '}
                  (Employee ID: <strong style={{ fontWeight: 700 }}>{empIdDisplay}</strong>) was
                  employed with <strong style={{ fontWeight: 700 }}>Mark Anthony Ventures</strong>{' '}
                  from <strong style={{ fontWeight: 700 }}>{joiningDateSlash}</strong> to{' '}
                  <strong style={{ fontWeight: 700 }}>{relievingDateSlash}</strong>.
                </p>

                <p style={{ marginBottom: '14px' }}>
                  At the time of separation, {pronouns.subj} last held the designation of{' '}
                  <strong style={{ fontWeight: 700 }}>
                    {letter.designation || 'Designation'}
                  </strong>{' '}
                  in the{' '}
                  <strong style={{ fontWeight: 700 }}>
                    {letter.department || 'Department'}
                  </strong>{' '}
                  department.
                </p>

                <p style={{ marginBottom: '14px' }}>
                  During their tenure, we found them to be sincere, hardworking, and professional.
                </p>

                <p style={{ marginBottom: '14px' }}>
                  We wish {pronouns.obj}{' '}
                  <strong style={{ fontWeight: 700 }}>
                    success and prosperity in all future endeavors.
                  </strong>
                </p>

                <p style={{ marginBottom: '14px' }}>
                  This Experience Certificate is issued upon the employee&apos;s request for
                  verification and employment record purposes.
                </p>
              </div>
            </>
          )}

          {isRelieving && (
            <>
              {/* Ref No, Date & EMP. ID. */}
              <div
                className="flex items-start justify-between gap-4"
                style={{
                  fontSize: '12.5px',
                  color: '#111827',
                  marginBottom: '22px',
                  lineHeight: 1.5,
                  paddingBottom: '8px',
                  borderBottom: '1px solid #e5e7eb',
                }}
              >
                <div>
                  <strong style={{ fontWeight: 700 }}>Ref No:</strong>{' '}
                  <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>
                    {letter.refNumber || 'MAV/HR/RL/2026/0001'}
                  </span>
                </div>
                <div className="text-right">
                  <div>
                    <strong style={{ fontWeight: 700 }}>Date:</strong> {issueDateSlash}
                  </div>
                  <div>
                    <strong style={{ fontWeight: 700 }}>EMP. ID.:</strong> {empIdDisplay}
                  </div>
                </div>
              </div>

              <div style={{ color: '#111827', fontSize: '13px', lineHeight: 1.65 }}>
                <p style={{ marginBottom: '14px' }}>
                  Dear{' '}
                  <strong style={{ fontWeight: 700 }}>
                    {pronouns.prefix} {letter.recipientName || 'Employee Name'}
                  </strong>
                  ,
                </p>

                <p style={{ marginBottom: '14px' }}>
                  With reference to your resignation and subsequent separation from{' '}
                  <strong style={{ fontWeight: 700 }}>Mark Anthony Ventures</strong>, we hereby
                  confirm that you have been relieved from your duties as{' '}
                  <strong style={{ fontWeight: 700 }}>
                    {letter.designation || 'Designation'}
                  </strong>{' '}
                  in the{' '}
                  <strong style={{ fontWeight: 700 }}>
                    {letter.department || 'Department'}
                  </strong>{' '}
                  department with effect from the close of business hours on{' '}
                  <strong style={{ fontWeight: 700 }}>{relievingDateSlash}</strong>.
                </p>

                <p style={{ marginBottom: '14px' }}>
                  We confirm that you have completed all required handover formalities, asset
                  returns, and exit clearance procedures with the organization.
                </p>

                <p style={{ marginBottom: '14px' }}>
                  We thank you for your contributions during your tenure with us (from{' '}
                  <strong style={{ fontWeight: 700 }}>{joiningDateSlash}</strong> to{' '}
                  <strong style={{ fontWeight: 700 }}>{relievingDateSlash}</strong>) and wish you
                  all the best in your future endeavors.
                </p>
              </div>
            </>
          )}

          {/* ====================================================
              3. SIGNATORY & BLUE CIRCULAR STAMP (Exact Match)
              ==================================================== */}
          <div
            className="flex items-end justify-between gap-4"
            style={{ marginTop: isExperience ? '28px' : '16px', fontSize: '13px', color: '#111827' }}
          >
            <div>
              {isOffer && <div style={{ marginBottom: '14px' }}>Yours Sincerely</div>}
              <div style={{ fontWeight: 700, marginBottom: '12px' }}>
                {isOffer ? 'For M and A Ventures' : 'For Mark Anthony Ventures'}
              </div>

            {/* Official Blue Circular Stamp with Signature Inside */}
            <div style={{ margin: '8px 0 14px 4px' }}>
              <svg
                width="116"
                height="116"
                viewBox="0 0 120 120"
                xmlns="http://www.w3.org/2000/svg"
                style={{ transform: 'rotate(-6deg)' }}
              >
                <defs>
                  <path id="stampTopArc" d="M 22,60 A 38,38 0 1,1 98,60" />
                  <path id="stampBottomArc" d="M 22,64 A 38,38 0 0,0 98,64" />
                </defs>

                {/* Outer & Inner Blue Stamp Rings */}
                <circle
                  cx="60"
                  cy="60"
                  r="52"
                  fill="none"
                  stroke="#1d4ed8"
                  strokeWidth="2.2"
                />
                <circle
                  cx="60"
                  cy="60"
                  r="48"
                  fill="none"
                  stroke="#1d4ed8"
                  strokeWidth="0.9"
                />
                <circle
                  cx="60"
                  cy="60"
                  r="31"
                  fill="none"
                  stroke="#1d4ed8"
                  strokeWidth="1.2"
                />

                {/* Top Curved Text: M & A VENTURES */}
                <text
                  fill="#1d4ed8"
                  fontSize="10.2"
                  fontWeight="700"
                  letterSpacing="1.1"
                  fontFamily="Arial, Helvetica, sans-serif"
                >
                  <textPath href="#stampTopArc" startOffset="50%" textAnchor="middle">
                    M &amp; A VENTURES
                  </textPath>
                </text>

                {/* Bottom Curved Text: BANGALORE */}
                <text
                  fill="#1d4ed8"
                  fontSize="9.8"
                  fontWeight="700"
                  letterSpacing="1.6"
                  fontFamily="Arial, Helvetica, sans-serif"
                >
                  <textPath href="#stampBottomArc" startOffset="50%" textAnchor="middle">
                    BANGALORE
                  </textPath>
                </text>

                {/* Side Dots */}
                <circle cx="20" cy="60" r="1.5" fill="#1d4ed8" />
                <circle cx="100" cy="60" r="1.5" fill="#1d4ed8" />

                {/* Signature Inside Stamp */}
                <text
                  x="60"
                  y="64"
                  textAnchor="middle"
                  fill="#1e40af"
                  fontSize="12.5"
                  fontStyle="italic"
                  fontFamily="Georgia, 'Times New Roman', serif"
                >
                  ShilpaKumari
                </text>
              </svg>
            </div>

            <div style={{ marginTop: '14px', fontSize: '12.5px', color: '#111827' }}>{hrName}</div>
            <div style={{ marginTop: '8px', fontSize: '12.5px', color: '#1f2937' }}>{hrTitle}</div>
            </div>
          </div>
        </div>
      </div>

      {/* ====================================================
          4. BOTTOM TAN / GOLD-BROWN FOOTER BAR (Exact Match)
          ==================================================== */}
      <div
        className="text-center"
        style={{
          backgroundColor: '#c48f5a',
          color: '#ffffff',
          padding: '14px 24px',
          fontSize: '11.5px',
          lineHeight: 1.5,
        }}
      >
        <div>
          Address : Espey center, 297, 3rd floor, amar jyothi layout, opp suvitas hospital,Domlur
        </div>
        <div>Bangalore: 560071&nbsp;&nbsp;Karnataka</div>
        <div>Website: Mark-anthony.in</div>
      </div>
    </div>
  );
}
