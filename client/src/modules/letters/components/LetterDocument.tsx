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
  const isIntern = Boolean(
    (letter.designation || '').toLowerCase().includes('intern') ||
      letter.probationMonths === 0,
  );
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
              ? isIntern
                ? 'Internship Offer Letter'
                : 'Offer Letter'
              : isRelieving
                ? 'RELIEVING LETTER'
                : isIntern
                  ? 'INTERNSHIP COMPLETION CERTIFICATE'
                  : 'EXPERIENCE LETTER'}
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
                        {isIntern ? 'Internship Role & Department' : 'Designation & Department'}
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb' }}>
                        {letter.designation || 'Designation'} &bull; {letter.department || 'Department'}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                        {isIntern ? 'Work Location & Reporting Mentor' : 'Work Location & Reporting Manager'}
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb' }}>
                        {letter.workLocation || 'Bangalore, Karnataka'} &bull; Reporting to:{' '}
                        {letter.reportingManager || 'Department Head / Team Lead'}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                        {isIntern ? 'Internship Duration' : 'Date of Joining (DOJ)'}
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700 }}>
                        {isIntern ? `${(letter as { internDuration?: string }).internDuration || '3'} Months (From ${joiningDateFormatted})` : joiningDateFormatted}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                        {isIntern ? 'Notice Period' : 'Probation & Notice Period'}
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb' }}>
                        {isIntern
                          ? '7 days written notice by either party during the internship tenure'
                          : `${letter.probationMonths ?? 3} Months Probation • Notice: ${letter.noticePeriodProbation || '15 days'} (during probation) / ${letter.noticePeriodConfirmed || '30 days'} (after confirmation)`}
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
                        {isIntern ? 'Monthly Stipend' : 'Monthly Fixed Salary (Gross)'}
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700 }}>
                        {isIntern ? (
                          <>&#8377;{Number(letter.monthlyGross || 0).toLocaleString('en-IN')} / month &bull; Payout: {letter.salaryPayoutDate || '7th of every month'}</>
                        ) : (
                          <>&#8377;{Number(letter.monthlyGross || 0).toLocaleString('en-IN')} / month (Annual Gross: &#8377;{Number(letter.annualGrossCtc || 0).toLocaleString('en-IN')}) &bull; Payout: {letter.salaryPayoutDate || '7th of every month'}</>
                        )}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                        {isIntern ? 'Conversion / PPO' : 'Performance Incentives'}
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb' }}>
                        {isIntern
                          ? 'Eligible for Pre-Placement Offer (PPO) / performance incentives based on evaluation'
                          : (letter.department || '').toLowerCase().includes('sales')
                            ? 'Applicable as per Sales Closure Performance Policy'
                            : 'Applicable as per Digital Lead Performance Policy'}
                      </td>
                    </tr>
                  </tbody>
                </table>

                {/* Department-Specific Clauses */}
                <div style={{ marginBottom: '12px' }}>
                  <div style={{ fontWeight: 700, color: '#111827', marginBottom: '4px', fontSize: '12px' }}>
                    Department Terms, Confidentiality &amp; Compliance:
                  </div>
                  <ul style={{ paddingLeft: '18px', margin: 0, listStyleType: 'disc' }}>
                    <li style={{ marginBottom: '4px' }}>
                      <strong>Role &amp; Operational Scope:</strong>{' '}
                      {isIntern
                        ? (letter.department || '').toLowerCase().includes('sales')
                          ? 'Assisting with client site visits, property/project briefings, CRM lead follow-ups, and builder coordination.'
                          : 'Assisting with ad campaign setup, social media creatives, lead funnel tracking, and performance analytics.'
                        : (letter.department || '').toLowerCase().includes('sales')
                          ? 'Active field travel, property/site visits, and client consultations as per business needs.'
                          : 'Managing real estate ad campaigns, lead funnels, creative assets, and analytics.'}
                    </li>
                    <li style={{ marginBottom: '4px' }}>
                      <strong>Client &amp; Digital Data Confidentiality:</strong> All CRM leads, client contact details, pricing sheets, builder agreements, ad accounts, and campaign data are strictly confidential property of Mark Anthony Ventures.
                    </li>
                    <li style={{ marginBottom: '4px' }}>
                      <strong>Non-Solicitation:</strong> During employment and for 12 months after separation, you shall not poach, solicit, or divert any company leads, clients, vendors, or builder contacts.
                    </li>
                    <li>
                      <strong>Joining Documents:</strong> Please submit copies of your Government ID (Aadhaar/PAN), educational certificates, and previous employment/relieving documents (if applicable) on your Date of Joining.
                    </li>
                  </ul>
                </div>

                <p style={{ marginBottom: '8px' }}>
                  Looking forward to welcoming you on board! Please accept this offer to confirm your joining.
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

              <div style={{ color: '#111827', fontSize: '12.5px', lineHeight: 1.6 }}>
                {isIntern ? (
                  <>
                    <p style={{ marginBottom: '12px' }}>
                      This is to certify that{' '}
                      <strong style={{ fontWeight: 700 }}>
                        {pronouns.prefix} {letter.recipientName || 'Intern Full Name'}
                      </strong>{' '}
                      (Intern ID: <strong style={{ fontWeight: 700 }}>{empIdDisplay}</strong>) has
                      successfully completed an internship with{' '}
                      <strong style={{ fontWeight: 700 }}>Mark Anthony Ventures</strong> in the{' '}
                      <strong style={{ fontWeight: 700 }}>
                        {letter.department || 'Department'}
                      </strong>{' '}
                      department from <strong style={{ fontWeight: 700 }}>{joiningDateSlash}</strong>{' '}
                      to <strong style={{ fontWeight: 700 }}>{relievingDateSlash}</strong>.
                    </p>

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
                            Intern Name &amp; ID
                          </td>
                          <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb' }}>
                            {letter.recipientName || 'Intern Full Name'} &bull; {empIdDisplay}
                          </td>
                        </tr>
                        <tr>
                          <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                            Internship Role &amp; Department
                          </td>
                          <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb' }}>
                            {letter.designation || 'Intern'} &bull; {letter.department || 'Department'}
                          </td>
                        </tr>
                        <tr>
                          <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                            Internship Duration
                          </td>
                          <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700 }}>
                            {joiningDateSlash} to {relievingDateSlash} ({(letter as { internDuration?: string }).internDuration || '3'} Months)
                          </td>
                        </tr>
                        <tr>
                          <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                            Work Location &amp; Mentor
                          </td>
                          <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb' }}>
                            {letter.workLocation || 'Bangalore, Karnataka'} &bull; Reporting to:{' '}
                            {letter.reportingManager || 'Department Head / Team Lead'}
                          </td>
                        </tr>
                      </tbody>
                    </table>

                    <div style={{ marginBottom: '12px' }}>
                      <div style={{ fontWeight: 700, color: '#111827', marginBottom: '4px', fontSize: '12px' }}>
                        Key Responsibilities &amp; Contributions:
                      </div>
                      <ul style={{ paddingLeft: '18px', margin: 0, listStyleType: 'disc' }}>
                        <li style={{ marginBottom: '4px' }}>
                          <strong>{(letter.department || '').toLowerCase().includes('sales') ? 'Sales Track' : 'Digital Track'}:</strong>{' '}
                          {(letter.department || '').toLowerCase().includes('sales')
                            ? 'Assisted in real estate client consultations, property/site visits, lead follow-ups, and CRM pipeline management for residential and commercial projects.'
                            : 'Supported digital lead-generation campaigns, real estate landing pages/portals, creative assets, and campaign performance reporting across digital channels.'}
                        </li>
                        <li>
                          <strong>Professional Conduct:</strong> Demonstrated strong initiative, adaptability, punctuality, and teamwork throughout the internship tenure.
                        </li>
                      </ul>
                    </div>

                    <p style={{ marginBottom: '10px' }}>
                      During this period,{' '}
                      <strong style={{ fontWeight: 700 }}>
                        {(letter.recipientName || 'Intern').split(/\s+/)[0]}
                      </strong>{' '}
                      exhibited sincere dedication and a keen willingness to learn within a fast-paced
                      real estate environment. We appreciate {pronouns.poss} contributions and wish{' '}
                      {pronouns.obj}{' '}
                      <strong style={{ fontWeight: 700 }}>
                        every success in future academic and professional endeavors.
                      </strong>
                    </p>
                  </>
                ) : (
                  <>
                <p style={{ marginBottom: '12px' }}>
                  This is to certify that{' '}
                  <strong style={{ fontWeight: 700 }}>
                    {pronouns.prefix} {letter.recipientName || 'Employee Name'}
                  </strong>{' '}
                  (Employee ID: <strong style={{ fontWeight: 700 }}>{empIdDisplay}</strong>) was
                  employed with <strong style={{ fontWeight: 700 }}>Mark Anthony Ventures (M and A Ventures)</strong>,{' '}
                  Bangalore, from <strong style={{ fontWeight: 700 }}>{joiningDateSlash}</strong> to{' '}
                  <strong style={{ fontWeight: 700 }}>{relievingDateSlash}</strong>. At the time of
                  separation, {pronouns.subj} held the position of{' '}
                  <strong style={{ fontWeight: 700 }}>
                    {letter.designation || 'Designation'}
                  </strong>{' '}
                  in the{' '}
                  <strong style={{ fontWeight: 700 }}>
                    {letter.department || 'Department'}
                  </strong>{' '}
                  department.
                </p>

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
                        Employment Tenure
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700 }}>
                        {joiningDateSlash} to {relievingDateSlash}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                        Work Location
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb' }}>
                        {letter.workLocation || 'Bangalore, Karnataka'}
                      </td>
                    </tr>
                  </tbody>
                </table>

                <div style={{ marginBottom: '12px' }}>
                  <div style={{ fontWeight: 700, color: '#111827', marginBottom: '4px', fontSize: '12px' }}>
                    Key Contributions &amp; Performance Highlights:
                  </div>
                  <ul style={{ paddingLeft: '18px', margin: 0, listStyleType: 'disc' }}>
                    <li style={{ marginBottom: '4px' }}>
                      <strong>Role Execution:</strong>{' '}
                      {isIntern
                        ? (letter.department || '').toLowerCase().includes('sales')
                          ? 'Assisted in client site visits, property consultations, CRM lead management, and sales operations.'
                          : 'Assisted in real estate digital campaigns, lead generation funnels, creative assets, and analytics.'
                        : (letter.department || '').toLowerCase().includes('sales')
                          ? 'Effectively managed client site visits, property consultations, and builder coordination to drive real estate closures.'
                          : 'Executed high-converting real estate performance campaigns, lead generation funnels, and digital brand assets.'}
                    </li>
                    <li>
                      <strong>Professional Conduct:</strong> Demonstrated strong ownership, target orientation, and collaborative teamwork across our real estate operations.
                    </li>
                  </ul>
                </div>

                <p style={{ marginBottom: '12px' }}>
                  During {pronouns.poss} tenure with Mark Anthony Ventures, we found{' '}
                  <strong style={{ fontWeight: 700 }}>
                    {letter.recipientName || 'Employee Name'}
                  </strong>{' '}
                  to be sincere, hardworking, and professional in {pronouns.poss} conduct.{' '}
                  <span style={{ textTransform: 'capitalize' }}>{pronouns.subj}</span> has been relieved
                  from services after completing all handover formalities.
                </p>

                <p style={{ marginBottom: '10px' }}>
                  We appreciate {pronouns.poss} valuable contributions to our organization and wish{' '}
                  {pronouns.obj}{' '}
                  <strong style={{ fontWeight: 700 }}>
                    continued growth and success in all future endeavors.
                  </strong>
                </p>
                  </>
                )}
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

              <div style={{ color: '#111827', fontSize: '12.5px', lineHeight: 1.6 }}>
                    <p style={{ marginBottom: '12px' }}>
                      Dear{' '}
                  <strong style={{ fontWeight: 700 }}>
                    {pronouns.prefix} {letter.recipientName || 'Employee Name'}
                  </strong>
                  ,
                </p>

                <p style={{ marginBottom: '12px' }}>
                  With reference to your resignation dated{' '}
                  <strong style={{ fontWeight: 700 }}>{issueDateSlash}</strong>, we confirm that your
                  resignation has been accepted by the management of{' '}
                  <strong style={{ fontWeight: 700 }}>
                    Mark Anthony Ventures (M and A Ventures)
                  </strong>
                  . You are hereby relieved from your duties and responsibilities effective from the
                  close of business hours on{' '}
                  <strong style={{ fontWeight: 700 }}>{relievingDateSlash}</strong>.
                </p>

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
                        Employee ID
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontFamily: 'monospace', fontWeight: 700 }}>
                        {empIdDisplay}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                        Designation &amp; Department
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb' }}>
                        {letter.designation || 'Designation'} &bull; {letter.department || 'Department'}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                        Work Location
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb' }}>
                        {letter.workLocation || 'Bangalore, Karnataka'}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                        Date of Joining (DOJ)
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb' }}>
                        {joiningDateSlash}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                        Last Working Day (LWD)
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700 }}>
                        {relievingDateSlash}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb', fontWeight: 700, backgroundColor: '#f9fafb' }}>
                        Full &amp; Final Clearance
                      </td>
                      <td style={{ padding: '6px 10px', border: '1px solid #e5e7eb' }}>
                        Handover completed &amp; all company assets/dues cleared
                      </td>
                    </tr>
                  </tbody>
                </table>

                <div style={{ marginBottom: '12px' }}>
                  <div style={{ fontWeight: 700, color: '#111827', marginBottom: '4px', fontSize: '12px' }}>
                    Post-Separation Confidentiality &amp; Non-Solicitation Obligations:
                  </div>
                  <ul style={{ paddingLeft: '18px', margin: 0, listStyleType: 'disc' }}>
                    <li style={{ marginBottom: '4px' }}>
                      <strong>Company Data &amp; Asset Confidentiality:</strong> All CRM leads, client contact databases, property pricing sheets, builder agreements, digital ad accounts, and proprietary creatives remain strictly confidential property of Mark Anthony Ventures.
                    </li>
                    <li>
                      <strong>Non-Solicitation:</strong> For a period of 12 months following your separation, you shall not poach, solicit, or divert any company leads, clients, or builder contacts.
                    </li>
                  </ul>
                </div>

                <p style={{ marginBottom: '10px' }}>
                  We thank you for your contributions during your tenure with us and wish you every
                  success in your future professional endeavors.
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
