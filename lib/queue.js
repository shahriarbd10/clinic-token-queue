// The queue rules. Pure functions: no clock, no storage, no screen.
// The staff screen, the public screen, the waiting estimate and the tests all use this one file,
// so the estimate can never follow a different rule from the "Call next" button.

export const MIN = 60_000;
const DHAKA = 6 * 60 * MIN; // Bangladesh is UTC+6 all year

export const DEFAULTS = {
  visitMinutes: 10, // used until real visits have been measured
  lateMinutes: 10, // an appointment keeps its priority up to this many minutes late
  maxInRow: 2, // after this many appointments in a row, one person from the line is called
};
export const LIMITS = { visitMinutes: [1, 180], lateMinutes: [0, 60], maxInRow: [1, 10] };
export const LEARN_AFTER = 3; // measured visits needed before the real average is used
export const LEARN_FROM = 10; // the average uses the last ten visits
export const MAX_PEOPLE = 60;
export const IDLE_RESET = 3 * 60 * MIN; // demo only: sample data returns after three quiet hours

export class RuleError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export const dayOf = (now) => new Date(now + DHAKA).toISOString().slice(0, 10);

export function timeToday(hhmm, now) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm ?? "");
  if (!m) throw new RuleError("Enter the appointment time, for example 14:30.");
  return Date.parse(`${dayOf(now)}T${hhmm}:00Z`) - DHAKA;
}

export function emptyState(now) {
  return {
    day: dayOf(now),
    changedAt: now,
    settings: { ...DEFAULTS },
    counter: { W: 0, A: 0 },
    people: [], // everyone who is still booked, waiting or missed
    current: null, // the person with the doctor
    inRow: 0, // appointments called in a row
    visits: [], // length of finished visits, in minutes
    done: [], // tokens that are finished, for the public screen
    undo: null,
  };
}

// ---------- who is next ----------

const by = (key) => (a, b) => a[key] - b[key] || a.arrivedAt - b.arrivedAt || a.seq - b.seq;

/**
 * 1. A person who missed the call and came back goes next, one time only.
 * 2. An appointment that is due goes first,
 * 3. but after two appointments in a row, one person from the normal line is called.
 * 4. The normal line is walk-ins and late appointments, in order of arrival.
 * 5. If nobody else is waiting, an early appointment is seen early.
 */
export function pickNext({ people, inRow, settings }, now) {
  const here = people.filter((p) => p.status === "waiting");
  const back = here.filter((p) => p.returnedAt).sort(by("returnedAt"));
  if (back.length) return { person: back[0], why: "back" };

  const rest = here.filter((p) => !p.returnedAt);
  const onTime = rest.filter((p) => p.type === "A" && !p.late).sort(by("apptAt"));
  const due = onTime.filter((p) => p.apptAt <= now);
  const line = rest.filter((p) => p.type === "W" || p.late).sort(by("arrivedAt"));

  const lineTurn = inRow >= settings.maxInRow && line.length > 0;
  if (due.length && !lineTurn) return { person: due[0], why: "due" };
  if (line.length) return { person: line[0], why: due.length ? "turn" : "line" };
  if (onTime.length) return { person: onTime[0], why: "early" };
  return null;
}

const rowAfter = (inRow, person, why) => {
  if (why === "back") return inRow; // a second chance does not change whose turn it is
  return person.type === "A" && !person.late ? inRow + 1 : 0;
};

// ---------- waiting time ----------

export function visitLength(state) {
  const last = state.visits.slice(-LEARN_FROM);
  if (last.length < LEARN_AFTER) return { minutes: state.settings.visitMinutes, learned: false, count: last.length };
  return { minutes: last.reduce((a, b) => a + b, 0) / last.length, learned: true, count: last.length };
}

/**
 * Plays the queue forward with pickNext and gives each person an expected start.
 * Appointments still to come are expected on time. Overdue ones who are not here are left out.
 */
export function forecast(state, now) {
  const visit = visitLength(state).minutes * MIN;
  let t = now;
  if (state.current) t += Math.max(0, visit - (now - state.current.calledAt));
  let inRow = state.inRow;
  let left = state.people.filter((p) => p.status === "waiting" || (p.status === "booked" && p.apptAt > now));
  const plan = [];
  while (left.length) {
    const people = left.map((p) =>
      p.status === "booked" && p.apptAt <= t ? { ...p, status: "waiting", arrivedAt: p.apptAt } : p,
    );
    const next = pickNext({ people, inRow, settings: state.settings }, t);
    if (!next) {
      t = Math.min(...left.map((p) => p.apptAt)); // the doctor waits for the next appointment
      continue;
    }
    plan.push({ id: next.person.id, startsAt: t });
    inRow = rowAfter(inRow, next.person, next.why);
    left = left.filter((p) => p.id !== next.person.id);
    t += visit;
  }
  return plan;
}

/** A range, not one number: from the expected start to one visit later, in steps of five minutes. */
export function waitRange(startsAt, now, visitMinutes) {
  const wait = Math.max(0, (startsAt - now) / MIN);
  return { from: Math.floor(wait / 5) * 5, to: Math.max(5, Math.ceil((wait + visitMinutes) / 5) * 5) };
}

// ---------- staff actions ----------

function cleanName(name) {
  const n = String(name ?? "").replace(/\s+/g, " ").trim();
  if (!n) throw new RuleError("Enter the customer's name.");
  if (n.length > 40) throw new RuleError("The name is too long. Use up to 40 characters.");
  return n;
}

function add(s, type, fields) {
  if (s.people.length >= MAX_PEOPLE) throw new RuleError(`The queue is full (${MAX_PEOPLE} people).`);
  const n = ++s.counter[type];
  const token = `${type}-${String(n).padStart(2, "0")}`;
  const person = {
    id: token, token, type, seq: s.counter.W + s.counter.A,
    status: "waiting", arrivedAt: null, apptAt: null, late: false, missedOnce: false, returnedAt: null,
    ...fields,
  };
  s.people.push(person);
  return person;
}

const isLate = (s, apptAt, arrivedAt) => arrivedAt > apptAt + s.settings.lateMinutes * MIN;

function find(s, id, status, message) {
  const p = s.people.find((x) => x.id === id);
  if (!p || !status.includes(p.status)) throw new RuleError(message, 409);
  return p;
}

const drop = (s, id) => { s.people = s.people.filter((p) => p.id !== id); };
const close = (s, p, result) => { s.done.push({ token: p.token, result }); };

function endVisit(s, now) {
  if (!s.current) return;
  const minutes = (now - s.current.calledAt) / MIN;
  // Under a minute, or six times the set time, is a wrong tap or a forgotten one. It must not spoil the average.
  if (minutes >= 1 && minutes <= s.settings.visitMinutes * 6) s.visits.push(minutes);
  s.visits = s.visits.slice(-LEARN_FROM);
  close(s, s.current, "seen");
  s.current = null;
}

function callNext(s, now) {
  const next = pickNext(s, now);
  if (!next) return null;
  const { person, why } = next;
  drop(s, person.id);
  s.current = { ...person, status: "called", calledAt: now, why, rowBefore: s.inRow };
  s.inRow = rowAfter(s.inRow, person, why);
  return s.current;
}

function sameCurrent(s, input) {
  if ((s.current?.id ?? null) !== (input.expect ?? null))
    throw new RuleError("The queue was changed on another screen. Check who is with the doctor, then try again.", 409);
}

const ACTIONS = {
  addWalkIn(s, input, now) {
    const p = add(s, "W", { name: cleanName(input.name), arrivedAt: now });
    return `Added ${p.token}`;
  },
  addAppointment(s, input, now) {
    const name = cleanName(input.name);
    const apptAt = timeToday(input.time, now);
    const here = Boolean(input.here);
    if (!here && isLate(s, apptAt, now))
      throw new RuleError('That time has already passed. If the customer is here now, tick "Already here".');
    const p = add(s, "A", {
      name, apptAt,
      status: here ? "waiting" : "booked",
      arrivedAt: here ? now : null,
      late: here && isLate(s, apptAt, now),
    });
    return `Added ${p.token}`;
  },
  arrive(s, input, now) {
    const p = find(s, input.id, ["booked"], "This customer is no longer on the booked list.");
    p.status = "waiting";
    p.arrivedAt = now;
    p.late = isLate(s, p.apptAt, now);
    return p.late ? `${p.token} came late and joins the normal line` : `${p.token} has arrived`;
  },
  call(s, input, now) {
    sameCurrent(s, input);
    const before = s.current;
    if (!before && !pickNext(s, now)) throw new RuleError("Nobody is waiting.");
    endVisit(s, now);
    const c = callNext(s, now);
    return c ? `Called ${c.token}` : `Finished ${before.token}. Nobody is waiting`;
  },
  finish(s, input, now) {
    sameCurrent(s, input);
    if (!s.current) throw new RuleError("Nobody is with the doctor.");
    const { token } = s.current;
    endVisit(s, now);
    return `Finished ${token}`;
  },
  notHere(s, input, now) {
    sameCurrent(s, input);
    if (!s.current) throw new RuleError("Nobody has been called.");
    const { calledAt, why, rowBefore, ...p } = s.current;
    s.current = null;
    s.inRow = rowBefore; // the doctor did not see this person, so the turn is not used
    if (p.missedOnce) close(s, p, "left"); // the second chance is used
    else s.people.push({ ...p, status: "missed", missedOnce: true, returnedAt: null });
    const c = callNext(s, now);
    return `${p.token} was not here. ${c ? `Called ${c.token}` : "Nobody else is waiting"}`;
  },
  back(s, input, now) {
    const p = find(s, input.id, ["missed"], "This customer is no longer on the missed list.");
    p.status = "waiting";
    p.returnedAt = now;
    return `${p.token} is back and goes next`;
  },
  remove(s, input) {
    const p = find(s, input.id, ["booked", "waiting", "missed"], "This customer is no longer in the queue.");
    drop(s, p.id);
    close(s, p, "left");
    return `Removed ${p.token}`;
  },
  settings(s, input) {
    for (const [key, [low, high]] of Object.entries(LIMITS)) {
      const n = String(input[key] ?? "").trim() === "" ? NaN : Number(input[key]); // an empty box is not zero
      if (!Number.isInteger(n) || n < low || n > high)
        throw new RuleError(`Use a whole number from ${low} to ${high}.`);
      s.settings[key] = n;
    }
    return "Changed the settings";
  },
  clear(s, _input, now) {
    Object.assign(s, { ...emptyState(now), settings: s.settings });
    return "Cleared the queue";
  },
  sample(s, _input, now) {
    Object.assign(s, sampleState(now));
    return "Loaded the sample data";
  },
};

/** Applies one action and returns a new state. The old state is kept once, for Undo. */
export function act(state, input, now) {
  if (input?.action === "undo") {
    if (!state.undo) throw new RuleError("There is nothing to undo.");
    if (input.undoAt !== state.undo.at)
      throw new RuleError("The queue was changed on another screen. Check it, then try again.", 409);
    return { ...structuredClone(state.undo.state), changedAt: now, undo: null };
  }
  if (!Object.hasOwn(ACTIONS, input?.action ?? "")) throw new RuleError("Unknown action.");
  const { undo, ...before } = state;
  const next = structuredClone(before);
  const label = ACTIONS[input.action](next, input, now);
  return { ...next, changedAt: now, undo: { label, at: now, state: before } };
}

/** Demo only: a new day, or three quiet hours, starts again with sample data. */
export function freshen(state, now) {
  const stale = !state || state.day !== dayOf(now) || now - state.changedAt > IDLE_RESET;
  return stale ? sampleState(now) : state;
}

// ---------- what each screen may see ----------

function rows(state, now) {
  const visit = visitLength(state).minutes;
  const plan = forecast(state, now);
  const at = new Map(plan.map((x, i) => [x.id, { ...x, i }]));
  const waitingIds = new Set(state.people.filter((p) => p.status === "waiting").map((p) => p.id));
  return state.people
    .map((p) => {
      const f = at.get(p.id);
      const before = f ? plan.slice(0, f.i) : [];
      return {
        p,
        order: f ? f.i : Infinity,
        ahead: before.filter((x) => waitingIds.has(x.id)).length,
        bookedAhead: before.filter((x) => !waitingIds.has(x.id)).length,
        aheadTokens: before.map((x) => x.id),
        startsAt: f ? f.startsAt : null,
        wait: f && p.status === "waiting" ? waitRange(f.startsAt, now, visit) : null,
      };
    })
    .sort((a, b) => a.order - b.order || (a.p.apptAt ?? 0) - (b.p.apptAt ?? 0) || a.p.seq - b.p.seq);
}

/** The answer to "how long if I come in now?": the wait of one more walk-in. */
function waitIfNew(state, now) {
  const extra = { id: "new", type: "W", seq: Infinity, status: "waiting", arrivedAt: now, apptAt: null, late: false, returnedAt: null };
  const { startsAt } = forecast({ ...state, people: [...state.people, extra] }, now).find((x) => x.id === "new");
  return waitRange(startsAt, now, visitLength(state).minutes);
}

export function staffView(state, now) {
  const next = pickNext(state, now);
  const list = rows(state, now).map(({ p, ahead, bookedAhead, wait, startsAt }) => ({
    id: p.id, token: p.token, name: p.name, type: p.type, status: p.status, apptAt: p.apptAt, arrivedAt: p.arrivedAt,
    late: p.late, back: Boolean(p.returnedAt), missedOnce: p.missedOnce, ahead, bookedAhead, wait, startsAt,
    overdue: p.status === "booked" && p.apptAt <= now,
  }));
  const c = state.current;
  return {
    now,
    current: c && { id: c.id, token: c.token, name: c.name, type: c.type, apptAt: c.apptAt, calledAt: c.calledAt, why: c.why, missedOnce: c.missedOnce },
    next: next && { id: next.person.id, token: next.person.token, name: next.person.name, why: next.why },
    waiting: list.filter((x) => x.status === "waiting"),
    booked: list.filter((x) => x.status === "booked"),
    missed: list.filter((x) => x.status === "missed"),
    seen: state.done.filter((d) => d.result === "seen").length,
    visit: visitLength(state),
    ifNew: waitIfNew(state, now),
    settings: state.settings,
    undo: state.undo && { label: state.undo.label, at: state.undo.at },
  };
}

/** Tokens only. Names never leave the server through this view. */
export function publicView(state, now) {
  const list = rows(state, now).map(({ p, ahead, bookedAhead, aheadTokens, wait, startsAt }) => ({
    token: p.token, type: p.type, status: p.status, apptAt: p.apptAt, late: p.late, ahead, bookedAhead, aheadTokens, wait, startsAt,
  }));
  return {
    now,
    current: state.current?.token ?? null,
    ifNew: waitIfNew(state, now),
    waiting: list.filter((x) => x.status === "waiting"),
    booked: list.filter((x) => x.status === "booked"),
    missed: list.filter((x) => x.status === "missed"),
    done: state.done,
    maxInRow: state.settings.maxInRow,
    lateMinutes: state.settings.lateMinutes,
  };
}

// ---------- sample data: every name is made up ----------

export function sampleState(now) {
  const s = emptyState(now);
  const slot = Math.floor(now / (5 * MIN)) * 5 * MIN; // round times, like a real appointment book
  const walk = (name, ago, more) => add(s, "W", { name, arrivedAt: now - ago * MIN, ...more });
  const appt = (name, inMin, ago, more) =>
    add(s, "A", { name, apptAt: slot + inMin * MIN, arrivedAt: ago === null ? null : now - ago * MIN, status: ago === null ? "booked" : "waiting", ...more });

  for (const p of [walk("Kamal Hossain", 58), appt("Farzana Akter", -40, 45), walk("Shirin Begum", 50)]) {
    drop(s, p.id);
    close(s, p, "seen");
  }
  s.visits = [9, 12, 8];
  const first = appt("Imran Kabir", -5, 12);
  drop(s, first.id);
  s.current = { ...first, status: "called", calledAt: now - 4 * MIN, why: "due", rowBefore: 0 };
  s.inRow = 1;

  walk("Jamal Mia", 35, { status: "missed", missedOnce: true });
  walk("Rahim Uddin", 24);
  walk("Sultana Parvin", 17);
  appt("Nusrat Jahan", 0, 8);
  appt("Tanvir Ahmed", 10, 3);
  walk("Abdul Karim", 6);
  appt("Mitu Rahman", 30, null);
  appt("Habib Sarker", 45, null);
  return s;
}
