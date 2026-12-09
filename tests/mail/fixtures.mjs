// Fictional mail, written the way these senders actually write, against the
// pipeline tests/mail/seed.mjs creates (Northwind x2, Globex; Initech and
// Summit closed). Each
// carries `expect`: what the classifier should make of it, read and checked
// by hand. Dates are relative to now so the search window sees them.
const ago = (h) => new Date(Date.now() - h * 3600_000).toISOString();

export const SRE = "2026-12-northwind-site-reliability-engineer-platform";
export const SPE = "2026-12-northwind-senior-platform-engineer-developer";
export const GLOBEX = "2026-12-globex-sr-systems-engineer-professional";
export const INITECH = "2026-08-initech-senior-platform-engineer";

export const MESSAGES = [
  {
    id: "18c1a0000000e001",
    from: "Northwind Recruiting <no-reply@us.greenhouse-mail.io>",
    subject: "Thank you for applying to Northwind",
    date: ago(70),
    text: "Hi Alex,\n\nThanks for applying to the Site Reliability Engineer - Core Services role at Northwind. Our team will review your application and reach out if there is a match.\n\nBest,\nNorthwind Talent Acquisition",
    expect: { kind: "received", app: SRE, suggest: "applied" },
  },
  {
    id: "18c1a0000000e002",
    from: "Jordan Pike <jordan.pike@northwind.example>",
    subject: "Northwind | Senior Platform Engineer - Build Tooling, next steps",
    date: ago(20),
    text: "Hi Alex,\n\nI'm a recruiter on the Northwind platform team. Your background caught my eye for the Senior Platform Engineer - Build Tooling opening. I'd love to set up a time for an initial call with you. Could you share your availability for a 30-minute chat this week?\n\nThanks,\nJordan",
    expect: { kind: "invite", app: SPE, suggest: "screen" },
  },
  {
    id: "18c1a0000000e003",
    from: "Northwind <no-reply@us.greenhouse-mail.io>",
    subject: "Your application to Northwind",
    date: ago(6),
    text: "Hello Alex,\n\nThank you for your interest in Northwind. We would like to schedule a phone screen with you. Please use the link below to pick a time: https://app.greenhouse.io/scheduling/abc123\n\nNorthwind Recruiting",
    expect: { kind: "invite", candidates: [SPE, SRE] },
  },
  {
    id: "18c1a0000000n001",
    from: "Globex Talent <careers@globex.example>",
    subject: "Update on your Globex application",
    date: ago(30),
    text: "Dear Alex,\n\nThank you for your interest in the Systems Engineer II (Customer Solutions) position and for the time you spent with us. After careful consideration, we have decided to move forward with other candidates whose experience more closely matches our needs. We will keep your resume on file for future interview opportunities.\n\nRegards,\nGlobex Talent Acquisition",
    expect: { kind: "rejection", app: GLOBEX, suggest: "rejected" },
  },
  {
    id: "18c1a0000000x001",
    from: "Initech <no-reply@ashbyhq.com>",
    subject: "Your application for Senior Platform Engineer at Initech",
    date: ago(40),
    text: "Hi Alex, thank you for applying. Unfortunately we will not be moving forward with your application at this time.",
    expect: { kind: "rejection", app: INITECH, suggest: null }, // already rejected: stored, no suggestion
  },
  {
    id: "18c1a0000000p001",
    from: "City Power <noreply@citypower.example>",
    subject: "Your statement is ready",
    date: ago(12),
    text: "Your Summit plan statement for November is ready. View your usage and bill online.",
    labels: ["INBOX", "CATEGORY_UPDATES"],
    expect: { dropped: true },
  },
  {
    id: "18c1a0000000r001",
    from: "Dana Whitfield <dana.whitfield@whitfield-recruiting.example>",
    subject: "Senior Network Engineer role, hybrid Shelbyville",
    date: ago(15),
    text: "Hi Alex,\n\nI'm an independent technical recruiter and came across your profile. My client is hiring a Senior Network Engineer to own their campus and data center network.\n\nLocation: Shelbyville, IL (hybrid, 2 days on site)\nCompensation: $150,000 - $175,000 base salary plus bonus.\n\nWould you be open to a quick call?\n\nDana",
    expect: { kind: "recruiter", tracks: ["a"], location: "ok", belowFloor: false },
  },
  {
    id: "18c1a0000000r002",
    from: "Sam Ortiz via LinkedIn <inmail-hit-reply@linkedin.com>",
    subject: "Senior Software Engineer opportunity",
    date: ago(16),
    text: "Hi Alex, I'm a talent partner at a fintech startup. Would you be open to a Senior Software Engineer role? Location: Austin, TX (on-site). Full-time.",
    expect: { kind: "recruiter", tracks: [] }, // stored, but not on Today: names no track title
  },
  {
    id: "18c1a0000000r003",
    from: "Priya Natarajan <priya@stackhire-staffing.example>",
    subject: "Infrastructure Engineer, fully remote, contract",
    date: ago(18),
    text: "Hello Alex, I'm a recruiter with StackHire. We're hiring for an Infrastructure Engineer on a 12-month contract, fully remote within the US. The rate is $95,000 - $110,000 annually. Are you interested in learning more?",
    expect: { kind: "recruiter", tracks: ["c", "a"], location: "ok", belowFloor: true },
  },
  {
    id: "18c1a0000000j001",
    from: "LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>",
    subject: "15 new jobs for 'network engineer'",
    date: ago(10),
    text: "Network Engineer, Umbrella Telecom, Springfield, IL. Senior Network Engineer, Hooli, Shelbyville, IL. See all jobs.",
    expect: { kind: "job_board", noBody: true },
  },
  {
    id: "18c1a0000000l001",
    from: "LinkedIn <notifications-noreply@linkedin.com>",
    subject: "Chris reacted to your post",
    date: ago(9),
    text: "Chris and 3 others reacted to your post about BGP.",
    expect: { dropped: true },
  },
  {
    id: "18c1a0000000w001",
    from: "DevOps Weekly <editor@devopsweekly.example>",
    subject: "DevOps Weekly #712: hiring trends and a role opportunity roundup",
    date: ago(8),
    listId: "<devopsweekly.list.example>",
    text: "This week: are you open to new opportunities? Our sponsor is a recruiter hiring for a Platform Engineer role.",
    expect: { dropped: true },
  },
  {
    id: "18c1a0000000s001",
    from: "Alex Example <alex.example@example.com>",
    to: "someone@example.com",
    subject: "Re: dinner",
    date: ago(5),
    text: "See you at 7.",
    labels: ["SENT"],
    expect: { dropped: true },
  },
];
