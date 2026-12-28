import type {
  Comment,
  FileEntry,
  Priority,
  TaskStatus,
  TaskType,
  V2Task,
  V2User,
} from "@vibeflow-tools/ui/v2";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.now();

function ago(ms: number): string {
  return new Date(NOW - ms).toISOString();
}

export const V2_USERS: readonly V2User[] = [
  { id: "MK", name: "Mira Kavanagh", initials: "MK", tone: "blue" },
  { id: "SO", name: "Sam Oduya", initials: "SO", tone: "green" },
  { id: "AP", name: "Ana Petrova", initials: "AP", tone: "amber" },
  { id: "ML", name: "Mei Lin", initials: "ML", tone: "violet" },
  { id: "TR", name: "Tomás Rivera", initials: "TR", tone: "pink" },
];

export const V2_CURRENT_USER = "MK";

interface Seed {
  code: string;
  status: TaskStatus;
  priority: Priority;
  title: string;
  tags: string[];
  subDone?: number;
  subTotal?: number;
  files?: number;
  verified?: boolean;
  assignee: string;
  type: TaskType;
  minsAgo: number;
  description?: string;
  agentPhase?: string;
  branchName?: string;
}

function buildTask(seed: Seed): V2Task {
  const user = V2_USERS.find((entry) => entry.id === seed.assignee);
  return {
    id: seed.code,
    code: seed.code,
    title: seed.title,
    description: seed.description,
    status: seed.status,
    priority: seed.priority,
    type: seed.type,
    assigneeId: seed.assignee,
    assigneeName: user?.name,
    tags: seed.tags,
    subtaskDone: seed.subDone ?? 0,
    subtaskTotal: seed.subTotal ?? 0,
    fileCount: seed.files ?? 0,
    verified: seed.verified,
    agentPhase: seed.agentPhase,
    branchName: seed.branchName,
    links: [],
    createdAt: ago(seed.minsAgo * MINUTE + 4 * DAY),
    updatedAt: ago(seed.minsAgo * MINUTE),
  };
}

const ROOT_SEEDS: Seed[] = [
  // Backlog
  { code: "VF-1421", status: "backlog", priority: "Medium", title: "Offline mode for the express checkout sheet", tags: ["checkout", "pwa"], subTotal: 4, files: 1, assignee: "AP", type: "Task", minsAgo: 2 * 1440, description: "Cache the express sheet shell and the last order summary so returning shoppers can open it without a connection, then reconcile on reconnect." },
  { code: "VF-1433", status: "backlog", priority: "High", title: "Currency rounding drifts by one cent on JPY carts", tags: ["payments", "pricing"], subDone: 1, subTotal: 3, files: 2, verified: true, assignee: "TR", type: "Bug", minsAgo: 3 * 1440, description: "Zero-decimal currencies are rounded twice — once in the line-item subtotal and again in the cart total. Use a single rounding point in minor units." },
  { code: "VF-1440", status: "backlog", priority: "Medium", title: "Save-card consent copy per region (SCA wording)", tags: ["payments", "legal"], subTotal: 2, files: 1, assignee: "ML", type: "Task", minsAgo: 4 * 1440, description: "The save-card consent string must vary for EU/UK (SCA) and US. Route the copy through the region config instead of a single string." },
  { code: "VF-1446", status: "backlog", priority: "Medium", title: "Retry policy for wallet authorisations when the bank declines", tags: ["payments", "reliability"], subTotal: 3, assignee: "SO", type: "Task", minsAgo: 5 * 1440, description: "Soft declines should allow one retry with a fresh idempotency key; hard declines must stop immediately and surface a clear message." },
  { code: "VF-1451", status: "backlog", priority: "Low", title: "Audit log for address autocomplete provider calls", tags: ["address", "privacy"], subTotal: 2, assignee: "AP", type: "Task", minsAgo: 7 * 1440, description: "Record provider request ids (never raw addresses) for 30 days so support can trace bad suggestions without holding PII." },
  { code: "VF-1455", status: "backlog", priority: "Medium", title: "Empty-cart guard for deep-linked express sheet", tags: ["checkout", "reliability"], subTotal: 3, files: 1, assignee: "MK", type: "Bug", minsAgo: 7 * 1440 + 120, description: "Opening the express sheet from a stale bookmark renders a blank summary. Redirect to the cart with a one-line notice instead." },

  // Todo
  { code: "VF-1398", status: "todo", priority: "High", title: "Show delivery estimate before payment for express wallets", tags: ["express", "checkout"], subDone: 2, subTotal: 5, files: 3, verified: true, assignee: "MK", type: "Task", minsAgo: 120, description: "Express wallets skip the address step, so the delivery promise must be resolved from the saved address before the payment button is shown." },
  { code: "VF-1406", status: "todo", priority: "High", title: "Split the payment step into intent and confirm routes", tags: ["payments", "refactor"], subTotal: 6, assignee: "SO", type: "Task", minsAgo: 180, description: "One route handles both creation and confirmation today. Split them so retries can re-confirm without minting a new intent." },
  { code: "VF-1412", status: "todo", priority: "High", title: "Promo code field loses focus after a failed apply", tags: ["promotions", "a11y"], subDone: 1, subTotal: 2, files: 1, assignee: "AP", type: "Bug", minsAgo: 240, description: "On validation failure the promo input remounts and steals focus to the page heading. Keep the input mounted and move focus to the error summary." },
  { code: "VF-1418", status: "todo", priority: "Medium", title: "Add a compact summary for multi-item orders in the express sheet", tags: ["express", "checkout"], subTotal: 2, assignee: "ML", type: "Task", minsAgo: 360, description: "Show “3 items · €84.20” with an expand affordance instead of listing every line item in the express sheet." },
  { code: "VF-1424", status: "todo", priority: "High", title: "3DS challenge timeout leaves the submit button disabled", tags: ["payments", "ios"], subDone: 1, subTotal: 3, files: 2, assignee: "SO", type: "Bug", minsAgo: 480, description: "If the challenge iframe times out, the confirm button stays disabled until reload. Re-enable it and show a retry affordance." },

  // In progress
  { code: "VF-1377", status: "in-progress", priority: "Critical", title: "Payment intent fails on Safari 17.4 inside the express sheet", tags: ["payments", "ios", "express"], subDone: 3, subTotal: 7, files: 4, verified: true, assignee: "MK", type: "Bug", minsAgo: 12, agentPhase: "working", branchName: "fix/VF-1377-safari-intent", description: "Safari 17.4 rejects createPaymentIntent when the express sheet opens from a cold WebView cache. Reproduced on iOS 17.4.1 at 390×844 and in the desktop responsive simulator.\n\nThe sheet reuses a stale client secret after the cart total changes, so the call returns payment_intent_mismatch. Fresh secret on totalChange fixes the sheet but double-fires confirm on slow networks." },
  { code: "VF-1391", status: "in-progress", priority: "Critical", title: "Apple Pay sheet dismisses on double-tap when totals re-render", tags: ["express", "ios"], subDone: 2, subTotal: 4, files: 2, assignee: "SO", type: "Bug", minsAgo: 26, agentPhase: "editing", branchName: "fix/VF-1391-applepay", description: "Re-rendering the totals replaces the sheet host node, which dismisses the native Apple Pay sheet. Keep the host stable and patch the total in place." },
  { code: "VF-1402", status: "in-progress", priority: "High", title: "Address autocomplete puts the county in the city field", tags: ["address", "regions"], subDone: 4, subTotal: 5, files: 1, assignee: "ML", type: "Bug", minsAgo: 60, branchName: "fix/VF-1402-address-map", description: "UK provider results carry a county field that is mapped into city. Map locality → city and county → region." },
  { code: "VF-1409", status: "in-progress", priority: "High", title: "Tax line refresh flickers after changing the shipping option", tags: ["pricing", "checkout"], subDone: 1, subTotal: 4, files: 1, assignee: "TR", type: "Bug", minsAgo: 120, branchName: "fix/VF-1409-tax-flicker", description: "The totals block unmounts while tax recalculates, causing a 300ms flash. Keep the previous value visible with a subtle busy state." },

  // Review
  { code: "VF-1364", status: "review", priority: "Critical", title: "Idempotency key on the confirm endpoint", tags: ["payments", "reliability"], subDone: 5, subTotal: 5, files: 3, verified: true, assignee: "SO", type: "Bug", minsAgo: 30, branchName: "fix/VF-1364-idempotency", description: "Network retries can double-confirm a payment. Accept an Idempotency-Key header and replay the stored response for 24h." },
  { code: "VF-1389", status: "review", priority: "High", title: "3DS challenge iframe blocks the submit button at 360px", tags: ["payments", "mobile"], subDone: 2, subTotal: 2, files: 5, verified: true, assignee: "AP", type: "Bug", minsAgo: 60, branchName: "fix/VF-1389-3ds-mobile", description: "At 360px the challenge iframe overlays the confirm button. Size the iframe to the viewport and keep the footer action reachable." },
  { code: "VF-1396", status: "review", priority: "Medium", title: "Currency picker should remember the last used region", tags: ["pricing", "regions"], subDone: 2, subTotal: 2, files: 2, assignee: "ML", type: "Task", minsAgo: 180, branchName: "feat/VF-1396-currency-memory", description: "Shoppers switching regions must reselect currency on every visit. Persist the choice per browser and preselect it." },

  // Done
  { code: "VF-1341", status: "done", priority: "Medium", title: "Crypto-free fallback when Apple Pay is unavailable", tags: ["express"], subDone: 2, subTotal: 2, files: 1, verified: true, assignee: "MK", type: "Task", minsAgo: 2 * 1440 },
  { code: "VF-1352", status: "done", priority: "High", title: "Shipping method radio group keyboard order", tags: ["checkout", "a11y"], subDone: 2, subTotal: 2, files: 1, verified: true, assignee: "AP", type: "Bug", minsAgo: 2 * 1440 + 60 },
  { code: "VF-1359", status: "done", priority: "High", title: "Retry card authorisation once on soft decline", tags: ["payments"], subDone: 3, subTotal: 3, files: 2, verified: true, assignee: "SO", type: "Task", minsAgo: 3 * 1440 },
  { code: "VF-1338", status: "done", priority: "Medium", title: "Express wallet button spacing on iPhone SE", tags: ["express", "ios"], subDone: 1, subTotal: 1, files: 1, verified: true, assignee: "AP", type: "Bug", minsAgo: 3 * 1440 + 120 },
  { code: "VF-1330", status: "done", priority: "Medium", title: "Order summary collapses when quantity changes", tags: ["checkout"], subDone: 1, subTotal: 1, assignee: "ML", type: "Bug", minsAgo: 4 * 1440 },
  { code: "VF-1327", status: "done", priority: "Medium", title: "Remove legacy address parser fallback", tags: ["address", "refactor"], subDone: 2, subTotal: 2, files: 1, verified: true, assignee: "SO", type: "Task", minsAgo: 4 * 1440 + 60 },
  { code: "VF-1321", status: "done", priority: "Medium", title: "Persist promo code across express sheet reopen", tags: ["promotions", "express"], subDone: 1, subTotal: 1, files: 1, verified: true, assignee: "MK", type: "Task", minsAgo: 5 * 1440 },
  { code: "VF-1318", status: "done", priority: "High", title: "Fix double currency conversion in checkout totals", tags: ["pricing"], subDone: 2, subTotal: 2, files: 1, verified: true, assignee: "TR", type: "Bug", minsAgo: 5 * 1440 + 60 },
  { code: "VF-1312", status: "done", priority: "Medium", title: "Guard against empty cart on direct express link", tags: ["checkout"], subDone: 1, subTotal: 1, assignee: "AP", type: "Bug", minsAgo: 6 * 1440 },
  { code: "VF-1307", status: "done", priority: "Low", title: "Log slow wallet authorisations with trace id", tags: ["payments", "observability"], subDone: 1, subTotal: 1, assignee: "SO", type: "Task", minsAgo: 6 * 1440 + 60 },
  { code: "VF-1304", status: "done", priority: "Low", title: "Align order confirmation copy with receipts", tags: ["checkout", "copy"], subDone: 1, subTotal: 1, files: 1, verified: true, assignee: "ML", type: "Task", minsAgo: 7 * 1440 },
];

const CHILD_SEEDS: Array<{
  code: string;
  status: TaskStatus;
  priority: Priority;
  title: string;
  tags: string[];
  files: number;
  verified?: boolean;
  assignee: string;
  minsAgo: number;
}> = [
  { code: "VF-1377.1", status: "done", priority: "High", title: "Reproduce on iOS 17.4.1 device + simulator", tags: ["ios"], files: 0, verified: true, assignee: "MK", minsAgo: 120 },
  { code: "VF-1377.2", status: "done", priority: "High", title: "Capture console + network trace", tags: ["ios"], files: 1, verified: true, assignee: "MK", minsAgo: 120 },
  { code: "VF-1377.3", status: "done", priority: "High", title: "Refresh client secret when cart total changes", tags: ["payments"], files: 1, verified: true, assignee: "SO", minsAgo: 60 },
  { code: "VF-1377.4", status: "review", priority: "High", title: "Gate confirm behind a single-flight guard", tags: ["payments"], files: 1, assignee: "SO", minsAgo: 40 },
  { code: "VF-1377.5", status: "in-progress", priority: "Medium", title: "Add regression test for double-fire on slow 3G", tags: ["payments", "qa"], files: 0, assignee: "MK", minsAgo: 20 },
  { code: "VF-1377.6", status: "todo", priority: "Medium", title: "Verify on 360px Safari sheet", tags: ["mobile"], files: 0, assignee: "AP", minsAgo: 10 },
  { code: "VF-1377.7", status: "backlog", priority: "Low", title: "Attach before/after capture", tags: ["docs"], files: 0, assignee: "ML", minsAgo: 5 },
];

function buildChild(
  seed: (typeof CHILD_SEEDS)[number],
  parent: V2Task,
): V2Task {
  const base = buildTask({
    ...seed,
    type: "Task",
    subDone: 0,
    subTotal: 0,
    description: `Subtask of ${parent.code}.`,
  });
  return {
    ...base,
    links: [{ type: "parent", taskId: parent.id }],
  };
}

const roots = ROOT_SEEDS.map(buildTask);
const parent1377 = roots.find((task) => task.code === "VF-1377");
const children = parent1377
  ? CHILD_SEEDS.map((seed) => buildChild(seed, parent1377))
  : [];

export const V2_TASKS: readonly V2Task[] = [...roots, ...children];

export const V2_COMMENTS: Record<string, Comment[]> = {
  "VF-1377": [
    {
      id: "comment-1",
      author: "SO",
      authorName: "Sam Oduya",
      text: "Confirmed the mismatch only happens when the total re-renders mid-sheet. I can reproduce it with a 20s test clock advance.",
      createdAt: ago(120 * MINUTE),
      type: "comment",
    },
    {
      id: "comment-2",
      author: "MK",
      authorName: "Mira Kavanagh",
      text: "Refreshing the secret on totalchange fixes the sheet but double-fires confirm on slow networks. Trace attached.",
      createdAt: ago(48 * MINUTE),
      type: "comment",
      isOwnComment: true,
    },
  ],
};

export const V2_FILES: Record<string, FileEntry[]> = {
  "VF-1377": [
    { name: "safari-17-4-console.log", size: 38 * 1024, system: true, url: "data:text/plain;charset=utf-8,console%20log", createdAt: ago(2 * HOUR), mimeType: "text/plain" },
    { name: "express-sheet-repro.mov", size: 6.2 * 1024 * 1024, url: "data:video/quicktime;base64,AAAA", createdAt: ago(3 * HOUR), mimeType: "video/quicktime" },
    { name: "intent-trace.json", size: 12 * 1024, url: "data:application/json;charset=utf-8,%7B%7D", createdAt: ago(2 * HOUR), mimeType: "application/json" },
    { name: "sheet-before-after.png", size: 410 * 1024, url: "data:image/png;base64,iVBORw0KGgo=", createdAt: ago(1 * HOUR), mimeType: "image/png" },
  ],
};

export function getTask(id: string): V2Task {
  const found = V2_TASKS.find((task) => task.id === id);
  if (!found) throw new Error(`Unknown fixture task: ${id}`);
  return found;
}

export function childTasksOf(parentId: string): V2Task[] {
  return V2_TASKS.filter((task) =>
    task.links?.some((link) => link.type === "parent" && link.taskId === parentId),
  );
}

export interface V2BoardFixtures {
  users: readonly V2User[];
  tasks: readonly V2Task[];
  comments: Record<string, Comment[]>;
  files: Record<string, FileEntry[]>;
  currentUserId: string;
}

export function boardFixtures(): V2BoardFixtures {
  return {
    users: V2_USERS,
    tasks: V2_TASKS,
    comments: V2_COMMENTS,
    files: V2_FILES,
    currentUserId: V2_CURRENT_USER,
  };
}
