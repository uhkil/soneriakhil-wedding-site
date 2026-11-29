/**
 * Soneri & Akhil — RSVP back end (Google Apps Script)
 *
 * This code lives inside the wedding Google Sheet (Extensions → Apps Script).
 * The website sends it requests; it reads the guest list from the Sheet and
 * writes RSVPs back. Guests log in with their name plus their passcode (one
 * per set of events: see "Passcodes" below). Each person can give
 * an email and phone (the invitation needs at least one of either), and the
 * invitation can leave one note. Saved
 * emails and phones are only ever sent back partly hidden (p•••h@gmail.com,
 * •••-•••-1234), and saved notes not at all.
 *
 * Tabs (setup() creates them; see apps-script/SETUP.md for the full guide):
 *   You fill in:  Guests (one row per person), Passcodes (your words), Events
 *   It fills in:  Summary (headcounts + copy-ready email and phone lists),
 *                 All Guests (everyone, with their answers), RSVPs (saved
 *                 answers), Party Responses (when each invitation last saved),
 *                 Change Log (every submission)
 *
 * The Guests tab: one row per person.
 *   first_name, last_name  their name, as they'd type it to log in
 *   household              blank = invited on their own. Everyone with the
 *                          same household name is one invitation; any of
 *                          them can RSVP for all of them.
 *   side, group, sub-group private notes for you (never sent to the website;
 *                          neither is any column you add yourself)
 *   invite_status          A: All Events / B: Some Events / O: Invited, Won't
 *                          Attend can log in. X: Backup List and XX: Not
 *                          Invited can't: their row turns light grey, and
 *                          they're left out of the counts until you change it.
 *                          (Blank counts as invited.)
 *   one column per event   (named by its event_id from the Events tab) — a
 *                          checkbox: checked = invited to that event
 *   plus_one               checked = may bring a guest
 *   under_age,             your planning notes (never sent to the website):
 *   drinks_alcohol,        a checkbox, Yes / No, and your own label for a
 *   hotel_id               hotel room (the same for everyone sharing it)
 *   guest_id               filled in automatically; don't change it
 *   passcode               (far right) filled in on its own, in grey, from the
 *                          Passcodes tab: the passcode for the events this
 *                          household is invited to. Type over it to give them
 *                          their own (it turns black); clear it to go back.
 *   soneri_bubble,         optional: what Soneri and Akhil say in the speech
 *   akhil_bubble           bubbles on the Home page to whoever logs in with
 *                          this row (blank = the usual words). Added on their
 *                          own; hover over the column title for tips.
 *
 * The website can ask for four things ("actions"):
 *   search   — find guests by first + last name
 *   verify   — check the guest's passcode (the one on their row); returns their invitation + a login token
 *   party    — reload an invitation's details using a saved login token
 *   submit   — save the invitation's RSVP
 *
 * After changing this code, you must publish a new version:
 * Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy.
 */

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const TAB = {
  settings: 'Settings',
  guests: 'Guests',
  events: 'Events',
  rsvps: 'RSVPs',
  responses: 'Party Responses',
  log: 'Change Log',
  summary: 'Summary',
  allGuests: 'All Guests',
  plannerAnswers: 'Planner Event Answers',
  passcodes: 'Passcodes',
}

// The Guests tab's columns: these, then one checkbox column per event (named
// by its event_id), then plus_one and guest_id.
const GUEST_COLUMNS_BEFORE = ['first_name', 'last_name', 'household', 'side', 'group', 'sub-group', 'invite_status']

// The invite statuses (the same as your original guest list), each with its
// colors in the Guests tab. Backup List and Not Invited are "on hold": they
// can't log in, their row is grey, and they aren't counted as invited.
const INVITE_STATUSES = [
  { code: 'A', label: 'A: All Events', background: '#2f6b45', color: '#ffffff' },
  { code: 'B', label: 'B: Some Events', background: '#d9ead3', color: '#2f6b45' },
  { code: 'O', label: "O: Invited, Won't Attend", background: '#f4cccc', color: '#a61c1c' },
  { code: 'X', label: 'X: Backup List', background: '#fce8b2', color: '#5c4600' },
  { code: 'XX', label: 'XX: Not Invited', background: '#a61c1c', color: '#ffffff' },
]
const ON_HOLD_GREY = '#b7bbc0'

/** "XX: Not Invited" → "XX" (the letters before the colon), uppercase. */
function statusCode(status) {
  const m = String(status || '').trim().match(/^([A-Za-z]+)\s*:/)
  return m ? m[1].toUpperCase() : ''
}

/** Backup List and Not Invited: not invited (yet). */
function isOnHold(status) {
  return /^X+$/.test(statusCode(status)) || /backup|not invited/i.test(String(status || ''))
}
const GUEST_COLUMNS_AFTER = ['plus_one', 'guest_id']

// Planner-only events: in the Events tab with planner_only = yes. They get an
// invited checkbox in Guests and columns in All Guests (where you type each
// guest's yes / no), but they never reach the website and don't change the
// passcodes (those still follow the website's events). Added once, on their
// own, at the top of the Events tab (they come first in the wedding's timeline).
// Events appear everywhere in the Sheet in the Events tab's order: drag its
// rows to reorder them.
const PLANNER_EVENTS = [
  ['grah-shanti', 'Grah Shanti'],
  ['mehendi', 'Mehendi'],
  ['haldi', 'Haldi'],
]

/** The Events tab's rows (all of them, in order). */
function readAllEvents() {
  return readTab(TAB.events).filter((ev) => ev.event_id)
}
/** Planner-only events: in this Sheet only, never on the website. */
function isPlannerOnly(ev) {
  return isYes(ev.planner_only)
}

// Whether someone from the wedding party has reached out to invite a guest
// (the "Contacted" column of your guest list, set by the parents). Blank
// counts as No. RSVP'd is also set on its own once they RSVP on the website,
// and is never undone.
const CONTACT_STATUSES = [
  { label: 'No', background: '#eceff1', color: '#5f6368' },
  { label: 'Contacted', background: '#fff4c2', color: '#5c4600' },
  { label: 'Followed up', background: '#fbe0de', color: '#8a2a22' },
  { label: "RSVP'd", background: '#d9f2e3', color: '#1b5e3a' },
]
const RSVPD = "RSVP'd"

/** The dropdown's exact wording for what was typed ('' → No), or null if it's none of them. */
function contactLabel(text) {
  const t = String(text || '').trim().toLowerCase().replace(/[’`]/g, "'")
  if (!t) return 'No'
  const found = CONTACT_STATUSES.find((c) => c.label.toLowerCase() === t || c.label.toLowerCase().replace(/'/g, '') === t.replace(/'/g, ''))
  return found ? found.label : null
}

// Which hotel a guest's "Where to stay" shows (the "hotel" column of your
// guest list, copied by Update). The website gets one choice per household:
// lbl / la (that hotel and its booking link), backup (a back-up hotel, if
// the first two fill up: "coming soon" on the website until its details are
// added there), booked (a thank-you: the wedding party booked their room),
// or soon ("coming soon": blank, No Hotel Link, anything else, or a
// household whose rows disagree). The labels match your guest list's dropdown.
const HOTEL_CHOICES = [
  { label: 'LBL', stay: 'lbl' }, // Live! by Loews
  { label: 'LA', stay: 'la' }, // Loews Arlington
  { label: 'Back-up Hotel', stay: 'backup' }, // (not chosen yet)
  { label: 'Booked by Wedding Party', stay: 'booked' },
  { label: 'No Hotel Link', stay: 'soon' },
]

/** The dropdown's exact wording for what was typed ('' stays ''), or null if it's none of them. */
function hotelLabel(text) {
  const t = String(text || '').toLowerCase().replace(/[^a-z]/g, '')
  if (!t) return ''
  if (t === 'lbl' || t === 'livebyloews') return 'LBL'
  if (t === 'la' || t === 'loewsarlington') return 'LA'
  if (t.startsWith('backup')) return 'Back-up Hotel'
  if (t.startsWith('booked')) return 'Booked by Wedding Party'
  if (t.startsWith('nohotel')) return 'No Hotel Link'
  return null
}

/** lbl / la / booked / soon for one guest's hotel value. */
function stayOf(text) {
  const label = hotelLabel(text)
  const found = HOTEL_CHOICES.find((h) => h.label === label)
  return found ? found.stay : 'soon'
}

/** A household's one choice: blanks follow the rest; filled-in values must agree, or it's "coming soon". */
function householdStay(members) {
  const stays = unique(members.filter((g) => String(g.hotel || '').trim()).map((g) => stayOf(g.hotel)))
  return stays.length === 1 ? stays[0] : 'soon'
}

// Your planning columns in the Guests tab (added on their own, right after
// plus_one). Only for you: never sent to the website. All Guests shows them.
const ADMIN_COLUMNS = {
  contacted: 'Has someone from the wedding party reached out to invite them? Copied from the "Contacted" column of your guest list by each Update (change it there, not here). RSVP’d is filled in on its own once they RSVP on the website. Private: never shown to guests.',
  hotel: 'Which hotel their “Where to stay” shows on the website: LBL (Live! by Loews), LA (Loews Arlington), Back-up Hotel (“coming soon” until its details are added to the website), Booked by Wedding Party (a thank-you, no link), or No Hotel Link / blank (“coming soon”). Copied from the "hotel" column of your guest list by each Update (change it there). Blank cells in your guest list take the family’s value; two different values in one family mean they see “coming soon”. Not the same as hotel_id (your room label).',
  under_age: 'Check if this guest is under age (e.g. a kid, or under 21). Private: never shown to guests.',
  drinks_alcohol: 'Yes or No (blank = don’t know yet). Private: never shown to guests.',
  hotel_id: 'Your own label for a hotel room (e.g. Room 1). Give everyone sharing a room the same label, even across households. Private: never shown to guests.',
  check_this: 'Filled in by the guest import: anything worth a second look about this guest (yellow). Fix it in your guest list: the note updates on the next Update (or Guest import → 4. Refresh). Row numbers are rows of your guest list. Private: never shown to guests.',
}

const HEADERS = {
  Settings: ['setting', 'value'],
  Events: ['event_id', 'name', 'date', 'time_of_day', 'time', 'location', 'address', 'attire', 'description'],
  // One extra column per event (yes / no) is added automatically after these.
  RSVPs: ['updated_at', 'party_id', 'party_name', 'guest_id', 'guest_name', 'plus_one', 'dietary', 'email', 'phone', 'note',
    // The invitation's mailing address: all in one cell, then its parts.
    'address', 'address_street', 'address_apt', 'address_city', 'address_state', 'address_zip', 'address_country'],
  'Party Responses': ['updated_at', 'party_id', 'party_name', 'email', 'phone', 'note', 'address'],
  'Change Log': ['submitted_at', 'party_id', 'party_name', 'who', 'answers', 'dietary'],
}

// The speech-bubble columns, and the tips shown when hovering over their titles.
const BUBBLE_TIPS =
  'Shown on the Home page after this guest logs in (blank = the usual words).\n\n' +
  '• Two short lines, up to about 20 characters each (about 40 in all), so it fits every phone.\n' +
  '• Choose where the line breaks with a / (e.g. "so glad you’re / coming, auntie!"), or press ⌘+Enter for a new line in the cell. Without one, it splits near the middle.\n' +
  '• Lowercase reads best, like the other bubbles. Emoji and :-) are fine.\n' +
  '• A cell over 44 characters turns red: too long for small phones.\n' +
  '• For a family, write it on the row of whoever will log in. If their cell is blank, another row of the household is used.\n' +
  '• Anyone who opens this invitation sees it.'
const BUBBLE_COLUMNS = {
  soneri_bubble: 'Soneri’s bubble (on the left). Usually: "we’re excited to / celebrate with you :-)"\n\n' + BUBBLE_TIPS,
  akhil_bubble: 'Akhil’s bubble (on the right). Usually: "welcome to our / wedding website!"\n\n' + BUBBLE_TIPS,
}
const BUBBLE_MAX = 44

const MAX_MATCHES = 5 // more matches than this → ask the guest to be more specific
const MAX_CODE_TRIES = 8 // wrong passcodes allowed per guest, per hour

// ---------------------------------------------------------------------------
// Entry points (Google calls these when the website sends a request)
// ---------------------------------------------------------------------------

/** Opening the web app URL in a browser shows this — handy for checking it's live. */
function doGet() {
  return json({ ok: true, message: 'RSVP service is running.' })
}

/** Every request from the website arrives here. */
function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents)
    switch (req.action) {
      case 'search':
        return json({ ok: true, ...searchGuests(req.name) })
      case 'verify':
        return json({ ok: true, ...verifyCode(req.guestId, req.code) })
      case 'party': {
        const list = loadGuestList()
        requireToken(req.partyId, req.token, list)
        return json({ ok: true, party: partyDetails(req.partyId, list) })
      }
      case 'submit': {
        const list = loadGuestList()
        requireToken(req.partyId, req.token, list)
        return json({ ok: true, party: saveRsvp(req, list) })
      }
      default:
        throw new UserError('Unknown request.')
    }
  } catch (err) {
    // UserErrors are friendly messages meant for the guest; anything else is a bug.
    if (err instanceof UserError) return json({ ok: false, error: err.message })
    console.error(err)
    return json({ ok: false, error: 'Something went wrong on our end. Please try again.' })
  }
}

// ---------------------------------------------------------------------------
// The guest list
// ---------------------------------------------------------------------------

/**
 * Reads the Guests and Events tabs. Returns:
 *   events — the Events tab's rows for the website's events, in order
 *            (plannerEvents: the planner-only ones; allEventIds: every id, in order)
 *   people — everyone who can be on an RSVP, including a "Your guest" spot
 *            right after anyone with plus_one checked. Each has: guestId,
 *            firstName, lastName, isPlusOne, invitedEvents (event ids),
 *            partyId, partyName, household, side, group, subGroup, inviteStatus,
 *            order (row in Guests), hostName (plus-ones)
 *   held   — guests on hold (X: Backup List, XX: Not Invited), the same way:
 *            they can't log in and aren't counted, but All Guests lists them
 *
 * An invitation ("party") is a household: everyone with the same household
 * name (ignoring capitals and extra spaces). Someone with no household is
 * their own invitation, under their guest id.
 */
function loadGuestList(fresh) {
  // Remembered for hours (see "Speed" below), so a guest's search, passcode,
  // and RSVP don't each re-read the whole Guests tab.
  if (!fresh) {
    const remembered = cacheGet('guestList')
    if (remembered) return remembered
  }
  // The Events and Guests tabs are each read once. The Guests tab is only
  // read again if new ids or passcodes were just written into it (rare).
  const allEvents = readAllEvents()
  const events = allEvents.filter((ev) => !isPlannerOnly(ev)) // the website's events
  const plannerEvents = allEvents.filter(isPlannerOnly).map((ev) => ({ event_id: ev.event_id, name: ev.name }))
  let guests = readGuests()
  if (ensureGuestIds(guests)) guests = readGuests()
  if (syncPasscodes(guests, events)) guests = readGuests()
  const people = []
  const held = [] // Backup List and Not Invited: listed in All Guests only
  guestObjects(guests).forEach((row, order) => {
    const fullName = `${row.first_name || ''} ${row.last_name || ''}`.trim()
    if (!row.guest_id || !fullName) return
    const household = row.household || ''
    const onHold = isOnHold(row.invite_status)
    const person = {
      order, // their place in the Guests tab
      guestId: row.guest_id,
      firstName: row.first_name || '',
      lastName: row.last_name || '',
      isPlusOne: false,
      inviteStatus: row.invite_status || '',
      contacted: row.contacted || '',
      hotel: row.hotel || '',
      invitedEvents: onHold ? [] : events.map((ev) => ev.event_id).filter((id) => isYes(row[id])),
      plannerInvites: onHold ? [] : plannerEvents.map((ev) => ev.event_id).filter((id) => isYes(row[id])), // (never sent to the website)
      partyId: household ? 'H:' + household.toLowerCase().replace(/\s+/g, ' ') : row.guest_id,
      partyName: household || fullName,
      household,
      side: row.side || '',
      group: row.group || '',
      passcode: row.passcode || '',
      soneriBubble: row.soneri_bubble || '',
      akhilBubble: row.akhil_bubble || '',
      subGroup: row['sub-group'] || row.sub_group || row.subgroup || '',
      // Planning notes, for All Guests only (never sent to the website).
      underAge: isYes(row.under_age),
      drinksAlcohol: row.drinks_alcohol || '',
      hotelId: row.hotel_id || '',
    }
    if (onHold) {
      held.push(person) // (no login, no plus-one spot, not counted)
      return
    }
    people.push(person)
    if (isYes(row.plus_one)) {
      // Their guest: same invitation, same events, name typed in on the RSVP.
      people.push({
        ...person,
        guestId: row.guest_id + '-guest',
        firstName: '',
        lastName: '',
        isPlusOne: true,
        hostName: fullName,
        underAge: false,
        drinksAlcohol: '',
      })
    }
  })
  // allEventIds: every event in the Events tab's order (for the reports).
  const list = { events, plannerEvents, allEventIds: allEvents.map((ev) => ev.event_id), people, held }
  cachePut('guestList', list)
  return list
}

/**
 * The whole Guests tab in one read: { sheet, header, rows }. rows stop at the
 * last row with a first or last name (skipping the hundreds of empty checkbox
 * rows below it). The speech-bubble columns are added first if missing.
 */
function readGuests() {
  const sheet = getTab(TAB.guests)
  let data = sheet.getDataRange().getDisplayValues()
  if (ensureBubbleColumns(sheet, (data[0] || []).map((h) => h.trim()))) data = sheet.getDataRange().getDisplayValues()
  const header = (data[0] || []).map((h) => h.trim())
  while (header.length && !header[header.length - 1]) header.pop() // up to the last titled column
  const nameCols = ['first_name', 'last_name'].map((h) => header.indexOf(h)).filter((i) => i >= 0)
  let last = data.length
  while (last > 1 && !nameCols.some((c) => (data[last - 1][c] || '').trim())) last--
  const rows = data.slice(1, last).map((r) => header.map((h, i) => r[i] || ''))
  return { sheet, header, rows }
}

/** The Guests tab's named rows as objects, by column title. */
function guestObjects(guests) {
  return guests.rows.map((r) => Object.fromEntries(guests.header.map((h, i) => [h, (r[i] || '').trim()])))
}

function guestHeader(sheet) {
  return sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getDisplayValues()[0].map((h) => h.trim())
}

/**
 * Gives every named row in the Guests tab a guest id (G0001, G0002, …) if it
 * doesn't have one yet, and a new one to any row that copied another row's
 * id. Runs on its own when you edit the Guests tab, and whenever the guest
 * list is re-read. Ids are never reused. Returns true if it wrote any.
 * (guests: the Guests tab already read by readGuests, to save reading it again.)
 */
function ensureGuestIds(guests) {
  guests = guests || readGuests()
  const { sheet, header } = guests
  const idCol = header.indexOf('guest_id')
  if (idCol === -1) {
    throw new Error('The Guests tab has no guest_id column. Use Wedding RSVP → Switch to the new guest list.')
  }
  const needsId = (rows) => {
    const seen = new Set()
    const ids = rows.map((r) => r[idCol].trim())
    const missing = []
    rows.forEach((r, i) => {
      const named = header.some((h, c) => (h === 'first_name' || h === 'last_name') && r[c].trim())
      if (!named) return
      if (!ids[i] || seen.has(ids[i])) missing.push(i)
      else seen.add(ids[i])
    })
    return { ids, missing }
  }
  if (!needsId(guests.rows).missing.length) return false

  const lock = LockService.getScriptLock()
  lock.waitLock(20000)
  try {
    const { ids, missing } = needsId(readGuests().rows) // again, now that no one else is writing
    // An id is never used twice, even after its guest is deleted (or their
    // answers would carry over to someone new): new ids continue after the
    // highest one ever given out, in Guests, in RSVPs, or remembered here.
    const props = PropertiesService.getScriptProperties()
    const saved = getTab(TAB.rsvps).getLastRow() > 1 ? readTab(TAB.rsvps).map((r) => r.guest_id) : []
    let next = ids.concat(saved).reduce((max, id) => {
      const m = String(id).match(/^G(\d+)/)
      return m ? Math.max(max, Number(m[1])) : max
    }, Number(props.getProperty('LAST_GUEST_ID') || 0))
    missing.forEach((i) => {
      next += 1
      sheet.getRange(i + 2, idCol + 1).setValue(guestIdFor(next))
    })
    props.setProperty('LAST_GUEST_ID', String(next))
    forgetRemembered()
  } finally {
    lock.releaseLock()
  }
  return true
}

// ---------------------------------------------------------------------------
// Passcodes: one per set of events
// ---------------------------------------------------------------------------
// Everyone invited to exactly the same events shares a passcode, so a guest
// who opens someone else's invitation with theirs can only see invitations
// with the very same events (nothing new to them). The Passcodes tab has one
// row per set of events found in the Guests tab, with its passcode (yours to
// type; a word is suggested), how many households, and their names (to copy
// for the group text).
//
// Each guest's own passcode is copied into the passcode column at the far
// right of the Guests tab, in grey. Typing over it gives that household their
// own passcode (it turns black and is left alone); clearing it puts the
// automatic one back. A cell holding another group's passcode is put back
// too, since it would open invitations with other events.

const PASSCODE_WORDS = ['MANGO', 'SUNSET', 'DISCO', 'MARIGOLD', 'LANTERN', 'JASMINE', 'CONFETTI', 'SPARKLER', 'HONEYBEE', 'DAHLIA', 'TWIRL', 'BLUEBERRY']
const PASSCODE_HEADER = ['events', 'passcode', 'households', 'guests', 'event_ids']
const AUTO_GREY = '#9aa0a6'

/**
 * Brings the Passcodes tab and every row's passcode up to date. It only writes
 * to the Sheet when something actually changed, so it's quick when nothing
 * has. Returns true if it changed anything in the Guests tab's values.
 * (snapshot / events: the Guests and Events tabs already read, if they were.)
 */
function syncPasscodes(snapshot, events) {
  const ss = SpreadsheetApp.getActive()
  snapshot = snapshot || readGuests() // (adds the speech-bubble columns first, so passcode is always the last column)
  events = events || readAllEvents().filter((ev) => !isPlannerOnly(ev)) // (planner-only events don't change passcodes)
  const guests = snapshot.sheet
  const header = snapshot.header.slice()
  let rows = snapshot.rows
  let wroteGuests = false

  // The passcode column, at the far right (added the first time).
  if (!header.includes('passcode')) {
    header.push('passcode')
    const col = header.length
    guests
      .getRange(1, col)
      .setValue('passcode')
      .setFontWeight('bold')
      .setNote(
        'Filled in automatically (grey) from the Passcodes tab: the passcode for the events this guest’s household is invited to.\n\n' +
          '• To give someone their own passcode, type over it. It turns black and stays.\n' +
          '• Clear the cell to go back to the automatic one.\n' +
          '• It can’t be another group’s passcode (that would let them see other events), so the script puts the right one back.\n\n' +
          'Guests log in with the passcode on their own row.'
      )
    guests.getRange(2, col, Math.max(guests.getMaxRows() - 1, 1), 1).setNumberFormat('@')
    rows = rows.map((r) => r.concat(['']))
    wroteGuests = true
  }
  const pcCol = header.indexOf('passcode')

  // Each household's set of events (everyone's checked boxes put together).
  const at = (name) => header.indexOf(name)
  const household = (r) => {
    const h = (r[at('household')] || '').trim()
    return h ? 'H:' + h.toLowerCase().replace(/\s+/g, ' ') : r[at('guest_id')] || r[at('first_name')] + ' ' + r[at('last_name')]
  }
  // (Guests on hold — Backup List, Not Invited — get no passcode until they're invited.)
  // (Nor do guests with no website event ticked: they can't log in, even with their family.)
  const onSite = (r) => events.some((ev) => at(ev.event_id) >= 0 && isYes(r[at(ev.event_id)]))
  const named = (r) => ((r[at('first_name')] || '').trim() || (r[at('last_name')] || '').trim()) && !isOnHold(r[at('invite_status')]) && onSite(r)
  const homes = {}
  rows.forEach((r) => {
    if (!named(r)) return
    const key = household(r)
    homes[key] = homes[key] || { ids: new Set(), rows: [] }
    events.forEach((ev) => at(ev.event_id) >= 0 && isYes(r[at(ev.event_id)]) && homes[key].ids.add(ev.event_id))
    homes[key].rows.push(r)
  })
  const comboOf = (home) => events.filter((ev) => home.ids.has(ev.event_id)).map((ev) => ev.event_id).join(' + ')

  // The Passcodes tab: keep the passcodes already chosen, add new sets of events.
  const tab = ss.getSheetByName(TAB.passcodes) || ss.insertSheet(TAB.passcodes)
  const saved = {}
  // What's in the tab now (also compared below, to rewrite it only if it changed).
  const current = tab.getLastRow() > 0 ? tab.getRange(1, 1, tab.getLastRow(), PASSCODE_HEADER.length).getDisplayValues() : []
  current.slice(1).forEach((r) => r[4] && (saved[r[4]] = r[1]))
  const combos = {}
  Object.values(homes).forEach((home) => {
    const key = comboOf(home)
    if (!key) return // invited to nothing yet
    combos[key] = combos[key] || { households: 0, rows: [] }
    combos[key].households += 1
    combos[key].rows.push(...home.rows)
  })
  Object.keys(saved).forEach((key) => (combos[key] = combos[key] || { households: 0, rows: [] }))
  // Words already taken: the groups' passcodes, and any typed over a row (so a
  // new suggestion never matches someone's own passcode).
  const props = PropertiesService.getScriptProperties()
  const autosBefore = props.getProperty('AUTO_PASSCODES') || '[]'
  const autos = new Set(JSON.parse(autosBefore))
  Object.values(saved).forEach((code) => autos.add(cleanCode(code)))
  const used = new Set(Object.values(saved).map(cleanCode))
  rows.forEach((r) => cleanCode(r[pcCol]) && !autos.has(cleanCode(r[pcCol])) && used.add(cleanCode(r[pcCol])))
  const order = (key) => events.findIndex((ev) => ev.event_id === key.split(' + ')[0]) * 100 - key.split(' + ').length
  const keys = Object.keys(combos).sort((a, b) => order(a) - order(b))
  keys.forEach((key) => {
    if (cleanCode(saved[key])) return
    saved[key] = PASSCODE_WORDS.find((w) => !used.has(w)) || 'PASSCODE' + (used.size + 1)
    used.add(cleanCode(saved[key]))
  })
  // Every row's passcode: the automatic one, unless it's been typed over
  // with something that isn't any group's passcode (theirs to keep). The
  // passcodes ever filled in automatically are remembered, so renaming a
  // group's passcode updates the rows that had the old one.
  keys.forEach((key) => autos.add(cleanCode(saved[key])))
  const values = []
  const colors = []
  let changed = false
  rows.forEach((r) => {
    const now = r[pcCol] || ''
    const key = named(r) ? comboOf(homes[household(r)]) : ''
    const auto = key ? saved[key] : ''
    const own = cleanCode(now) && !autos.has(cleanCode(now))
    const value = own ? now : auto
    if (value !== now) changed = true
    values.push([value])
    colors.push([own ? '#000000' : AUTO_GREY])
  })
  // The colours are only repainted when they'd come out different from last
  // time (remembered as one letter per row: k = black, g = grey), since
  // reading them back from the Sheet would be another slow trip.
  const colorKey = colors.map((c) => (c[0] === AUTO_GREY ? 'g' : 'k')).join('')
  const colorsBefore = props.getProperty('PASSCODE_COLORS')
  if (rows.length) {
    const range = guests.getRange(2, pcCol + 1, rows.length, 1)
    if (changed) range.setValues(values)
    if (changed || colorKey !== colorsBefore) range.setFontColors(colors)
  }
  if (colorKey !== colorsBefore) props.setProperty('PASSCODE_COLORS', colorKey)
  if (changed || wroteGuests) CacheService.getScriptCache().remove('guestList')
  const autosNow = JSON.stringify([...autos])
  if (autosNow !== autosBefore) props.setProperty('AUTO_PASSCODES', autosNow)

  // The Passcodes tab itself.
  const nameOf = (id) => (events.find((ev) => ev.event_id === id) || {}).name || id
  const table = [PASSCODE_HEADER].concat(
    keys.map((key) => [
      key.split(' + ').map(nameOf).join(' · '),
      saved[key],
      combos[key].households,
      combos[key].rows
        .map((r) => {
          const name = `${r[at('first_name')]} ${r[at('last_name')]}`.trim()
          const code = cleanCode(r[pcCol])
          return code && !autos.has(code) ? `${name} (own passcode: ${r[pcCol]})` : name
        })
        .join(', '),
      key,
    ])
  )
  // Rewritten (with its notes and formatting) only when something in it changed.
  const same = (a, b) => a.length === b.length && a.every((r, i) => r.every((v, j) => String(v) === String(b[i][j] || '')))
  if (same(table, current)) return changed || wroteGuests
  tab.clearContents()
  tab.getRange(1, 1, table.length, PASSCODE_HEADER.length).setNumberFormat('@').setValues(table)
  tab.getRange(1, 1, 1, PASSCODE_HEADER.length).setFontWeight('bold')
  tab.setFrozenRows(1)
  tab.getRange(1, 2).setNote(
    'The passcode for everyone invited to exactly these events. A word is suggested: type your own over it.\n\n' +
      'Each passcode must be different (a red cell means two are the same). Changing one updates the Guests tab and logs those households out.'
  )
  tab.getRange(1, 4).setNote('Everyone with this passcode: copy it to see who to text it to.')
  tab.getRange(1, 5).setNote('How the script recognizes this set of events. Don’t change it.')
  tab.getRange(2, 5, Math.max(keys.length, 1), 1).setFontColor(AUTO_GREY)
  const passCells = tab.getRange(2, 2, Math.max(tab.getMaxRows() - 1, 1), 1)
  tab.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=AND(B2<>"",COUNTIF(B:B,B2)>1)')
      .setBackground('#fbe0de')
      .setFontColor('#8a2a22')
      .setRanges([passCells])
      .build(),
  ])
  tab.setColumnWidth(1, 320)
  tab.setColumnWidth(4, 420)
  return changed || wroteGuests
}

/**
 * Adds the speech-bubble columns (soneri_bubble, akhil_bubble) to the end of
 * the Guests tab if they aren't there yet: bold titles with tips on hover, and
 * cells that turn red when a message is too long for small phones.
 * Returns true if it added any.
 */
function ensureBubbleColumns(sheet, header) {
  sheet = sheet || getTab(TAB.guests)
  header = (header || guestHeader(sheet)).slice()
  while (header.length && !header[header.length - 1]) header.pop() // after the last titled column
  let added = false
  Object.keys(BUBBLE_COLUMNS).forEach((name) => {
    if (header.includes(name)) return
    added = true
    header.push(name)
    const col = header.length
    sheet.getRange(1, col).setValue(name).setFontWeight('bold').setNote(BUBBLE_COLUMNS[name])
    sheet.setColumnWidth(col, 260)
    const cells = sheet.getRange(2, col, Math.max(sheet.getMaxRows() - 1, 1), 1)
    cells.setNumberFormat('@').setWrap(true)
    sheet.setConditionalFormatRules(sheet.getConditionalFormatRules().concat([bubbleRule(sheet, col)]))
  })
  return added
}

/**
 * Adds your planning columns (under_age, drinks_alcohol, hotel_id) right
 * after plus_one, if they aren't there yet, each with its checkbox or
 * dropdown and a tip on hover. Returns true if it added any.
 */
function ensureAdminColumns(sheet) {
  sheet = sheet || getTab(TAB.guests)
  let added = false
  Object.keys(ADMIN_COLUMNS).forEach((name) => {
    const header = guestHeader(sheet)
    if (header.includes(name)) return
    added = true
    // After plus_one, or after the planning column just before this one.
    const names = ['plus_one'].concat(Object.keys(ADMIN_COLUMNS))
    const before = names.slice(0, names.indexOf(name)).reverse().map((h) => header.indexOf(h) + 1).find((c) => c > 0)
    let col = header.filter(Boolean).length + 1
    if (before) {
      sheet.insertColumnAfter(before)
      col = before + 1
    }
    sheet.getRange(1, col).setValue(name).setFontWeight('bold').setNote(ADMIN_COLUMNS[name])
    const cells = sheet.getRange(2, col, Math.max(sheet.getMaxRows() - 1, 1), 1)
    cells.clearDataValidations() // (a new column copies the one to its left, checkboxes too)
    cells.clearContent() // (…and their "false" values)
    adminColumnFormat(name, cells)
  })
  return added
}

/** A planning column's checkbox or dropdown. */
function adminColumnFormat(name, cells) {
  if (name === 'hotel') {
    cells.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(HOTEL_CHOICES.map((h) => h.label), true).setAllowInvalid(true).build())
  }
  if (name === 'contacted') {
    cells.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(CONTACT_STATUSES.map((c) => c.label), true).setAllowInvalid(true).build())
  }
  if (name === 'under_age') cells.insertCheckboxes()
  if (name === 'drinks_alcohol') {
    cells.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['Yes', 'No'], true).setAllowInvalid(false).build())
  }
  if (name === 'hotel_id' || name === 'check_this') cells.setNumberFormat('@')
}

/** A speech-bubble column's cells turn red when the message is too long for small phones. */
function bubbleRule(sheet, col) {
  const letter = columnLetter(col)
  return SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied(`=LEN(${letter}2)>${BUBBLE_MAX}`)
    .setBackground('#fbe0de')
    .setFontColor('#8a2a22')
    .setRanges([sheet.getRange(2, col, Math.max(sheet.getMaxRows() - 1, 1), 1)])
    .build()
}

/**
 * Google runs this whenever someone edits the Sheet. Edits to Guests, Events,
 * or Settings show up on the website right away (the remembered copies are
 * forgotten), and new guests get their ids.
 */
function onEdit(e) {
  try {
    const name = e && e.range ? e.range.getSheet().getName() : ''
    if ([TAB.guests, TAB.events, TAB.settings, TAB.passcodes].includes(name)) forgetRemembered()
    if (name === TAB.guests) ensureGuestIds()
    // Checking an event box, editing a passcode cell, or changing a group's
    // passcode: every row's passcode is brought up to date.
    if ([TAB.guests, TAB.events, TAB.passcodes].includes(name)) syncPasscodes()
    // An answer typed for a planner-only event in All Guests: saved safely.
    if (name === TAB.allGuests) savePlannerAnswers(e.range)
    // A changed invite status: All Guests and Summary catch up too.
    if (name === TAB.guests) {
      const statusCol = guestHeader(getTab(TAB.guests)).indexOf('invite_status') + 1
      const r = e.range
      if (statusCol && r.getColumn() <= statusCol && statusCol <= r.getLastColumn()) refreshSoon()
    }
  } catch (err) {
    console.error(err) // the ids are filled in on the next request instead
  }
}

// ---------------------------------------------------------------------------
// Speed: remembering the guest list
// ---------------------------------------------------------------------------
// Reading the Sheet is the slow part of every request. The guest list is
// remembered (in Google's cache, packed small) for up to 6 hours, Google's
// longest. It's never out of date, because it's forgotten right away whenever
// it could have changed:
//   • any edit to Guests, Events, Settings, or Passcodes (onEdit above)
//   • adding or deleting rows or columns (onSheetChange below)
//   • Wedding RSVP → Refresh Summary and All Guests
// and every 10 minutes keepWarm (below) reads it fresh anyway. Saved answers
// (RSVPs) are never remembered: they're always read fresh.

const REMEMBER_SECONDS = 6 * 60 * 60
const WARM_EVERY_MINUTES = 10 // Google allows 1, 5, 10, 15, or 30

function cacheGet(key) {
  try {
    const packed = CacheService.getScriptCache().get(key)
    if (!packed) return null
    const blob = Utilities.newBlob(Utilities.base64Decode(packed), 'application/x-gzip')
    return JSON.parse(Utilities.ungzip(blob).getDataAsString())
  } catch (err) {
    return null
  }
}

function cachePut(key, value) {
  try {
    const packed = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(value))).getBytes())
    if (packed.length < 90000) CacheService.getScriptCache().put(key, packed, REMEMBER_SECONDS) // (Google's limit is 100 KB)
  } catch (err) {
    // too big or the cache is unavailable: it just reads the Sheet each time
  }
}

function forgetRemembered() {
  CacheService.getScriptCache().removeAll(['guestList', 'passcode'])
}

/**
 * Runs every 10 minutes (see turnOnSpeedUps): keeps the script awake and the
 * guest list fresh in memory, so even the first guest in a while gets a quick
 * reply. It reads the Sheet and only writes if something needs fixing (new
 * guest ids, passcodes), so it's quick.
 */
function keepWarm() {
  loadGuestList(true)
}

/**
 * Google runs this when rows or columns are added or deleted (which onEdit
 * doesn't notice), so a deleted guest disappears from the website right away.
 * Turned on by turnOnSpeedUps.
 */
function onSheetChange(e) {
  if (e && e.changeType === 'EDIT') return // (onEdit handles these)
  forgetRemembered()
}

/**
 * One time: turns on keepWarm (every 10 minutes) and onSheetChange. Wedding
 * RSVP → Turn on speed-ups runs it. Safe to run again: it never adds
 * duplicates.
 */
function turnOnSpeedUps() {
  ScriptApp.getProjectTriggers()
    .filter((t) => ['keepWarm', 'onSheetChange'].includes(t.getHandlerFunction()))
    .forEach((t) => ScriptApp.deleteTrigger(t))
  ScriptApp.newTrigger('keepWarm').timeBased().everyMinutes(WARM_EVERY_MINUTES).create()
  ScriptApp.newTrigger('onSheetChange').forSpreadsheet(SpreadsheetApp.getActive()).onChange().create()
  keepWarm()
  try {
    SpreadsheetApp.getUi().alert('Speed-ups are on. The website will stay quick, even after a quiet spell.')
  } catch (err) {
    console.log('Speed-ups are on.') // (run from the editor: no Sheet window to show it in)
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/**
 * Finds guests by their full first and last name. Each typed name must match a
 * whole name on the guest list (ignoring case and accents), so the guest list
 * can't be pieced together by trying a few letters at a time. Middle names and
 * two-part names work: "Mary Smith" finds "Mary Ann Smith".
 */
function searchGuests(name) {
  const words = normalize(name).split(' ').filter(Boolean)
  if (words.length < 2) throw new UserError('Please enter your first and last name.')
  const first = words[0]
  const last = words[words.length - 1]

  const matches = loadGuestList().people.filter((g) => {
    if (g.isPlusOne || !onWebsite(g)) return false // plus-ones log in through the person who invited them
    const firstNames = normalize(g.firstName).split(' ')
    const lastNames = normalize(g.lastName).split(' ')
    return firstNames.includes(first) && lastNames.includes(last)
  })

  if (matches.length === 0) {
    throw new UserError("We couldn't find that name. Try your full first and last name, as on your invitation.")
  }
  if (matches.length > MAX_MATCHES) {
    throw new UserError('Please type your full first and last name.')
  }
  // Only enough to tell people apart: the name, and the household name (shown
  // only when two guests share a name). Never side, group, or other details.
  return {
    matches: matches.map((g) => ({
      guestId: g.guestId,
      name: `${g.firstName} ${g.lastName}`,
      partyName: g.household,
    })),
  }
}

/**
 * Whether a guest is on the website at all: invited to at least one website
 * event. Guests with none ticked (or only Grah Shanti / Mehendi / Haldi) can't
 * be found, can't log in, and don't show in their family's invitation. They're
 * still in All Guests and Summary.
 */
function onWebsite(g) {
  return g.invitedEvents.length > 0
}

/** Checks the guest's passcode, then opens their invitation. */
function verifyCode(guestId, code) {
  const cache = CacheService.getScriptCache()
  const triesKey = 'tries:' + guestId
  const tries = Number(cache.get(triesKey) || 0)
  if (tries >= MAX_CODE_TRIES) {
    throw new UserError('Too many tries. Please wait an hour, or reach out to us.')
  }

  const list = loadGuestList()
  const guest = list.people.find((g) => g.guestId === String(guestId) && !g.isPlusOne && onWebsite(g))
  // Each guest's passcode is the one on their own row of the Guests tab (see
  // syncPasscodes): it only opens invitations it was given to.
  if (guest && !cleanCode(guest.passcode)) {
    throw new UserError("Your invitation isn't ready yet. Please reach out to us.")
  }
  if (!guest || cleanCode(code) !== cleanCode(guest.passcode)) {
    cache.put(triesKey, String(tries + 1), 60 * 60)
    throw new UserError("That password doesn't match. Check the password we sent you and try again.")
  }

  cache.remove(triesKey)
  return { token: makeToken(guest.partyId, list), party: partyDetails(guest.partyId, list) }
}

/**
 * Everything the website needs about one invitation (and nothing private).
 * (rsvps: the RSVPs tab already read by readRsvps, to save reading it again.)
 */
function partyDetails(partyId, list, rsvps) {
  list = list || loadGuestList()
  rsvps = rsvps || readRsvps()
  const members = list.people.filter((g) => g.partyId === partyId && onWebsite(g))
  if (!members.length) throw new UserError('We could not find your invitation.')

  const guests = members.map((g) => ({
    guestId: g.guestId,
    firstName: g.firstName,
    lastName: g.lastName,
    isPlusOne: g.isPlusOne,
    invitedEvents: g.invitedEvents,
  }))

  // Only events someone on this invitation is invited to, in the Events tab's order.
  const invited = new Set(guests.flatMap((g) => g.invitedEvents))
  const events = list.events
    .filter((ev) => invited.has(ev.event_id))
    .map((ev) => ({
      id: ev.event_id,
      name: ev.name,
      date: ev.date,
      timeOfDay: ev.time_of_day,
      time: ev.time,
      location: ev.location,
      address: ev.address,
      attire: ev.attire,
      description: ev.description,
    }))

  // Previous answers, so guests can review and change them. Saved emails and
  // phones are sent partly hidden; notes only as whether one is saved.
  const memberIds = new Set(guests.map((g) => g.guestId))
  const answers = {}
  const onFile = {}
  let addressOnFile = '' // the place ("Dallas, TX"), or "outside the US"
  let addressMasked = null // each part partly hidden, shown in grey in its box
  rsvps.rows
    .filter((r) => memberIds.has(r.guest_id))
    .forEach((r) => {
      if (r.address && !addressOnFile) {
        const abroad = r.address_country === 'Outside the US'
        addressOnFile = abroad
          ? 'outside the US' // (the website then shows the box as checked)
          : [r.address_city, r.address_state].filter(Boolean).join(', ')
        if (!abroad) {
          addressMasked = {
            street: maskMiddle(r.address_street, 2),
            apt: maskMiddle(r.address_apt, 2),
            city: maskMiddle(r.address_city, 2),
            state: r.address_state, // just the state: not private on its own
            zip: String(r.address_zip || '').slice(0, 3) + '••',
          }
        }
      }
      const attending = {}
      events.forEach((ev) => {
        if (r[ev.id]) attending[ev.id] = r[ev.id]
      })
      answers[r.guest_id] = { name: r.guest_name, dietary: r.dietary, attending }
      onFile[r.guest_id] = {
        email: r.email ? maskEmail(r.email) : '',
        phone: r.phone ? maskPhone(r.phone) : '',
        note: r.note || '', // their own note, in full (only ever sent to their own invitation)
      }
    })
  return {
    partyId,
    partyName: members[0].partyName,
    stay: householdStay(members.filter((g) => !g.isPlusOne)), // which "Where to stay" they see (lbl / la / booked / soon)
    guests,
    events,
    answers,
    onFile, // by guest id: { email: 'p•••h@gmail.com', phone: '•••-•••-1234', note: 'So excited!' } ('' if not saved)
    // Answered = anyone on it has saved answers (worked out per person, so
    // renaming a household or moving someone between households keeps it right).
    hasResponded: Object.keys(answers).length > 0,
    addressOnFile,
    addressMasked,
    lastRsvpAt: rsvps.lastSaved(memberIds), // when this invitation last saved its RSVP ('' if never)
    // What Soneri and Akhil say in the Home page's speech bubbles, by guest id
    // (only rows with something written; the website uses the row of whoever
    // logged in, else another row of the household, else the usual words).
    bubbles: Object.fromEntries(
      members
        .filter((g) => !g.isPlusOne && (g.soneriBubble || g.akhilBubble))
        .map((g) => [g.guestId, { soneri: g.soneriBubble || '', akhil: g.akhilBubble || '' }])
    ),
  }
}

/**
 * The RSVPs tab: { rows, lastSaved }. rows are its rows as objects (like
 * readTab). lastSaved(guestIds) is when any of those guests last saved an
 * RSVP: the latest updated_at, as an ISO date the website turns into the
 * guest's own time ('' if never). (updated_at is read as real dates, not as
 * they're shown in the Sheet, so the Sheet's date format doesn't matter.)
 */
function readRsvps() {
  const sheet = getTab(TAB.rsvps)
  const [first, ...data] = sheet.getDataRange().getDisplayValues()
  const header = (first || []).map((h) => h.trim())
  const rows = data
    .filter((r) => r.some((cell) => cell.trim() !== ''))
    .map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] || '').trim()])))
  const idCol = header.indexOf('guest_id')
  const whenCol = header.indexOf('updated_at')
  const ids = idCol < 0 ? [] : data.map((r) => r[idCol].trim())
  const whens = whenCol < 0 || !data.length ? [] : sheet.getRange(2, whenCol + 1, data.length, 1).getValues().map((r) => r[0])
  function lastSaved(memberIds) {
    let latest = null
    whens.forEach((when, i) => {
      if (memberIds.has(ids[i]) && when instanceof Date && (!latest || when > latest)) latest = when
    })
    return latest ? latest.toISOString() : ''
  }
  return { rows, lastSaved }
}

/**
 * Saves an invitation's RSVP: one row per guest in RSVPs, one row in Party
 * Responses, a record of the submission in Change Log, then refreshes the
 * Summary and All Guests tabs.
 */
function saveRsvp(req, list) {
  const rsvpsBefore = readRsvps()
  const details = partyDetails(req.partyId, list, rsvpsBefore)
  const guestsById = byId(details.guests, 'guestId')
  const eventsById = byId(details.events, 'id')
  const allEventIds = list.events.map((ev) => ev.event_id)
  const savedRows = byId(rsvpsBefore.rows.filter((r) => guestsById[r.guest_id]), 'guest_id')
  const now = new Date()

  // The mailing address (one for the whole invitation). Blank boxes keep the
  // saved one; otherwise it's checked and tidied, and saved on every row.
  const savedAddressRow = Object.values(savedRows).find((r) => r.address) || {}
  const newAddress = cleanAddress(req.address, savedAddressRow)
  const address = newAddress || Object.fromEntries(ADDRESS_COLUMNS.map((c) => [c, savedAddressRow[c] || '']))

  // Check everything first, so a mistake never leaves a half-saved RSVP.
  const guestRows = []
  ;(req.guests || []).forEach((g) => {
    const guest = guestsById[g.guestId]
    if (!guest) return // ignore anyone not in this party
    // Record yes/no only for events this guest is invited to.
    const attending = {}
    guest.invitedEvents.forEach((id) => {
      const answer = g.attending && g.attending[id]
      attending[id] = answer === 'yes' || answer === 'no' ? answer : ''
    })
    let name = `${guest.firstName} ${guest.lastName}`.trim()
    if (guest.isPlusOne) {
      name = limit(g.name, 100)
      if (!name && Object.values(attending).includes('yes')) {
        throw new UserError("Please add your guest's name.")
      }
    }
    // Emails and phone numbers are optional per person (the invitation needs
    // at least one of either; checked below), but any that's typed must look
    // right. A blank box keeps what's already saved.
    const saved = savedRows[guest.guestId] || {}
    const email = (limit(g.email, 200) || saved.email || '').toLowerCase()
    // Phones are saved as 214-555-1234 in the US, or with + and the country
    // code otherwise (+91 98765 43210). Older saved ones are tidied too.
    const phone = sheetPhone(limit(g.phone, 40) || saved.phone || '')
    const note = limit(g.note, 1000) || saved.note || ''
    const who = name || 'your guest'
    if (email && (!EMAIL.test(email) || COM_TYPO.test(email))) throw new UserError(`Please check the email for ${who}.`)
    if (phone && !isValidPhone(phone)) throw new UserError(`Please check the phone number for ${who}.`)
    guestRows.push({
      updated_at: now,
      party_id: details.partyId,
      party_name: details.partyName,
      guest_id: guest.guestId,
      guest_name: name,
      plus_one: guest.isPlusOne ? 'yes' : '',
      dietary: limit(g.dietary, 500),
      email,
      phone,
      note,
      ...address,
      ...attending,
      // For the Change Log: "Sangeet: yes · Reception: no"
      _summary: guest.invitedEvents
        .map((id) => `${eventsById[id] ? eventsById[id].name : id}: ${attending[id] || '—'}`)
        .join(' · '),
    })
  })

  // The invitation needs at least one email or phone number (from anyone on
  // it, typed now or already saved).
  if (!guestRows.some((r) => r.email || r.phone)) {
    throw new UserError('Please add at least one email or phone number for your invitation.')
  }

  // When this party last saved (any older party-wide contact info is kept as it was).
  const savedResponse = readTab(TAB.responses).find((r) => r.party_id === details.partyId) || {}
  const responseRow = {
    updated_at: now,
    party_id: details.partyId,
    party_name: details.partyName,
    email: savedResponse.email || '',
    phone: savedResponse.phone || '',
    note: savedResponse.note || '',
    address: address.address || savedResponse.address || '',
  }

  // Only one save at a time, so two guests saving at once can't collide.
  const lock = LockService.getScriptLock()
  lock.waitLock(20000)
  try {
    const rsvps = getTab(TAB.rsvps)
    const rsvpHeader = ensureColumns(rsvps, HEADERS.RSVPs.concat(allEventIds))
    upsertRows(rsvps, rsvpHeader, 'guest_id', guestRows)

    const responses = getTab(TAB.responses)
    upsertRows(responses, ensureColumns(responses, HEADERS['Party Responses']), 'party_id', [responseRow])

    const log = getTab(TAB.log)
    const logHeader = ensureColumns(log, HEADERS['Change Log'])
    appendObjects(
      log,
      logHeader,
      guestRows.map((r) => ({
        submitted_at: now,
        party_id: details.partyId,
        party_name: details.partyName,
        who: r.guest_name || '(unnamed plus-one)',
        answers: `${r._summary} · email: ${r.email || '—'} · phone: ${r.phone || '—'} · note: ${r.note || '—'} · address: ${r.address || '—'}`,
        dietary: r.dietary,
      }))
    )
  } finally {
    lock.releaseLock()
  }

  refreshSoon() // Summary and All Guests catch up about a minute later
  return partyDetails(req.partyId, list)
}


// ---------------------------------------------------------------------------
// Login tokens
// ---------------------------------------------------------------------------
// After the right passcode, the website gets a token: a signature of the
// party's id + its passcode(s), made with a secret only this script knows.
// The website saves it so guests stay logged in. Changing a household's
// passcode logs that household out.

function makeToken(partyId, list) {
  const codes = (list || loadGuestList()).people
    .filter((g) => g.partyId === partyId && !g.isPlusOne && onWebsite(g))
    .map((g) => cleanCode(g.passcode))
  const key = [...new Set(codes)].sort().join(',')
  const sig = Utilities.computeHmacSha256Signature(`${partyId}|${key}`, secret())
  return Utilities.base64EncodeWebSafe(sig)
}

function requireToken(partyId, token, list) {
  list = list || loadGuestList()
  const exists = list.people.some((g) => g.partyId === partyId && onWebsite(g))
  if (!exists || !token || token !== makeToken(partyId, list)) {
    throw new UserError('Please find your invitation again.')
  }
}

function secret() {
  const props = PropertiesService.getScriptProperties()
  let value = props.getProperty('TOKEN_SECRET')
  if (!value) {
    value = Utilities.getUuid() + Utilities.getUuid()
    props.setProperty('TOKEN_SECRET', value)
  }
  return value
}

// ---------------------------------------------------------------------------
// Sheet helpers
// ---------------------------------------------------------------------------

function getTab(name) {
  const sheet = SpreadsheetApp.getActive().getSheetByName(name)
  if (!sheet) throw new Error(`Missing tab "${name}". Run setup(), or use Wedding RSVP → Switch to the new guest list.`)
  return sheet
}

/** Reads a tab into a list of objects, using the header row as keys. Skips blank rows. */
function readTab(name) {
  const [header, ...rows] = getTab(name).getDataRange().getDisplayValues()
  return rows
    .filter((r) => r.some((cell) => cell.trim() !== ''))
    .map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] || '').trim()])))
}

/** Makes sure the header row has these columns (adding any missing ones); returns the header. */
function ensureColumns(sheet, columns) {
  const width = Math.max(sheet.getLastColumn(), 1)
  const header = sheet.getRange(1, 1, 1, width).getValues()[0].map(String)
  while (header.length && !header[header.length - 1]) header.pop() // drop trailing blanks
  columns.forEach((c) => {
    if (!header.includes(c)) {
      header.push(c)
      sheet.getRange(1, header.length).setValue(c).setFontWeight('bold')
    }
  })
  return header
}

/**
 * Guest-typed text is always saved as plain text. Without this, an answer
 * starting with "=" (or + - @) would become a formula in the Sheet, and a
 * crafted formula could send other cells to an outside website. A leading
 * apostrophe tells Sheets "this is text"; it isn't shown in the cell.
 */
function asText(value) {
  // (Also plain numbers like ZIP code 07030, so Sheets keeps the leading zero.)
  return typeof value === 'string' && (/^[=+\-@]/.test(value) || /^\d+$/.test(value)) ? "'" + value : value
}

/** For each item: updates the row whose keyColumn matches, or adds a new row
 *  at the bottom (the key column is read once for all of them). */
function upsertRows(sheet, header, keyColumn, items) {
  const keyIndex = header.indexOf(keyColumn)
  const keys = sheet.getLastRow() > 1
    ? sheet.getRange(2, keyIndex + 1, sheet.getLastRow() - 1, 1).getDisplayValues().map((r) => r[0])
    : []
  const added = []
  items.forEach((data) => {
    const values = header.map((h) => asText(h in data ? data[h] : ''))
    const found = keys.indexOf(String(data[keyColumn]))
    if (found === -1) added.push(data)
    else sheet.getRange(found + 2, 1, 1, values.length).setValues([values])
  })
  appendObjects(sheet, header, added)
}

/** Adds new rows at the bottom (in one go), matching values to the header's columns. */
function appendObjects(sheet, header, items) {
  if (!items.length) return
  const values = items.map((data) => header.map((h) => asText(h in data ? data[h] : '')))
  const at = sheet.getLastRow() + 1
  // Room at the bottom first (a tab starts with 1,000 rows; the Change Log outgrows that).
  const short = at + values.length - 1 - sheet.getMaxRows()
  if (short > 0) sheet.insertRowsAfter(sheet.getMaxRows(), short)
  sheet.getRange(at, 1, values.length, header.length).setValues(values)
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

// The same email checks the website does: something@something.ending (2+
// letters), and not a common slip on ".com" like ".con".
const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[a-z]{2,}$/i
const COM_TYPO = /\.(con|cmo|ocm|vom|xom|cpm|comm|coom|om)$/i

// Phone numbers, the same way the website does them (src/guest/contact.js).
//   US: 214-555-1234   India: +91 98765 43210   UK: +44 7911 123456
//   anywhere else: +33612345678
function formatPhone(text) {
  const raw = String(text).trim()
  let d = raw.replace(/\D/g, '')
  if (!raw.startsWith('+')) {
    if (d.length === 11 && d[0] === '1') d = d.slice(1)
    return usStyle(d.slice(0, 10))
  }
  d = d.slice(0, 15)
  if (d.startsWith('1')) return joinParts('+1', [usStyle(d.slice(1, 11))])
  if (d.startsWith('91')) return joinParts('+91', groups(d.slice(2, 12), [5, 5]))
  if (d.startsWith('44')) {
    const rest = d.slice(2).replace(/^0/, '')
    return joinParts('+44', groups(rest.slice(0, 10), [4, 6]))
  }
  return '+' + d
}

/** What the Sheet saves: like formatPhone, but US numbers without the "+1". */
function sheetPhone(text) {
  return formatPhone(text).replace(/^\+1 /, '')
}

function isValidPhone(phone) {
  return (
    /^\d{3}-\d{3}-\d{4}$/.test(phone) ||
    /^\+1 \d{3}-\d{3}-\d{4}$/.test(phone) ||
    /^\+91 \d{5} \d{5}$/.test(phone) ||
    /^\+44 \d{4} \d{5,6}$/.test(phone) ||
    (/^\+\d{8,15}$/.test(phone) && !/^\+(1|91|44)/.test(phone))
  )
}

function usStyle(d) {
  return [d.slice(0, 3), d.slice(3, 6), d.slice(6)].filter(Boolean).join('-')
}
function groups(d, sizes) {
  const parts = []
  let i = 0
  sizes.forEach((n) => {
    if (i < d.length) parts.push(d.slice(i, i + n))
    i += n
  })
  return parts
}
function joinParts(code, parts) {
  return [code].concat(parts.filter(Boolean)).join(' ')
}

// The mailing address, the same way the website checks it (src/guest/address.js).
const ADDRESS_COLUMNS = ['address', 'address_street', 'address_apt', 'address_city', 'address_state', 'address_zip', 'address_country']
const US_STATE_CODES = ('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY ' +
  'NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY AS GU MP PR VI AA AE AP').split(' ')

/**
 * The address the guest typed → its columns (with "address" all in one
 * cell: "123 Main St, Apt 4, Dallas, TX 75201"), or null if they left it
 * blank (keep the saved one). A mistake is a friendly UserError.
 */
function cleanAddress(raw, saved) {
  if (!raw || typeof raw !== 'object') return null
  // "I don't live in the United States": no address, just that.
  if (raw.country && raw.country !== 'US') {
    const none = Object.fromEntries(ADDRESS_COLUMNS.map((c) => [c, '']))
    return { ...none, address: 'Lives outside the US', address_country: 'Outside the US' }
  }
  const typed = {}
  ;['street', 'apt', 'city', 'state', 'zip'].forEach((k) => (typed[k] = limit(raw[k], 150)))
  if (!Object.values(typed).some(Boolean)) return null // all blank: keep the saved one
  // A box left blank keeps its saved part (so changing just the apartment,
  // say, doesn't mean typing the whole address again).
  const before = saved && saved.address_country === 'United States' ? saved : {}
  const a = {}
  ;['street', 'apt', 'city', 'state', 'zip'].forEach((k) => (a[k] = typed[k] || before['address_' + k] || ''))
  if (!a.street) throw new UserError('Please add the street for your mailing address.')
  if (!a.city) throw new UserError('Please add the city for your mailing address.')
  a.state = a.state.toUpperCase()
  if (!US_STATE_CODES.includes(a.state)) throw new UserError('Please choose the state for your mailing address.')
  if (!/^\d{5}(-\d{4})?$/.test(a.zip)) throw new UserError('Please check the ZIP code (5 digits).')
  return {
    address: `${a.street}${a.apt ? ', ' + a.apt : ''}, ${a.city}, ${a.state} ${a.zip}`,
    address_street: a.street,
    address_apt: a.apt,
    address_city: a.city,
    address_state: a.state,
    address_zip: a.zip,
    address_country: 'United States',
  }
}

/** "1600 E Randol Mill Rd" → "16•• • •••••• •••• Rd": the first and last few
 *  letters show, the rest (but not the spaces) are hidden. */
function maskMiddle(text, keep) {
  const t = String(text || '')
  if (!t) return ''
  const k = t.replace(/\s/g, '').length <= keep * 2 + 1 ? 1 : keep
  return t
    .split('')
    .map((ch, i) => (/\s/.test(ch) || i < k || i >= t.length - k ? ch : '•'))
    .join('')
}

/** priya.shah@gmail.com → p•••h@gmail.com */
function maskEmail(email) {
  const at = email.lastIndexOf('@')
  if (at < 1) return '•••'
  const local = email.slice(0, at)
  const shown = local.length <= 2 ? local[0] + '•••' : local[0] + '•••' + local.slice(-1)
  return shown + email.slice(at)
}

/** 214-555-1234 → •••-•••-1234; +91 98765 43210 → +91 ••••• •3210 */
function maskPhone(phone) {
  const m = String(phone).match(/^(\+\d+ )?(.*)$/)
  const code = m[1] || ''
  let keep = 4
  const hidden = m[2]
    .split('')
    .reverse()
    .map((ch) => (/\d/.test(ch) ? (keep-- > 0 ? ch : '•') : ch))
    .reverse()
    .join('')
  return code + hidden
}

class UserError extends Error {}

function json(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON)
}

/** Lowercase, no accents or punctuation: "Zoë O'Brien" → "zoe obrien". */
function normalize(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s-]/g, '')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Passcodes ignore case, spaces, and dashes: "sun-flower" = "SUNFLOWER". */
function cleanCode(code) {
  return String(code || '').toUpperCase().replace(/[\s-]/g, '')
}

/** True for a checked checkbox, or "yes", "y", "x" typed in. */
function isYes(value) {
  return ['yes', 'y', 'true', 'x'].includes(String(value || '').trim().toLowerCase())
}

/** Column number → its letters: 1 → A, 27 → AA. */
function columnLetter(n) {
  let letters = ''
  for (; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters
  return letters
}

/** A conditional-format formula: "the invite status in this column (row 2 on) is on hold". */
function onHoldFormula(letter) {
  const cell = `$${letter}2`
  return `=OR(REGEXMATCH(${cell},"^\\s*[Xx]+\\s*:"),REGEXMATCH(LOWER(${cell}),"backup|not invited"))`
}

function byId(list, key) {
  return Object.fromEntries(list.map((item) => [item[key], item]))
}

function limit(text, max) {
  return String(text || '').trim().slice(0, max)
}


// ---------------------------------------------------------------------------
// The Summary and All Guests tabs, and the "Wedding RSVP" menu
// ---------------------------------------------------------------------------

/**
 * Rebuilds the Summary and All Guests tabs. Runs after every RSVP; you can
 * also run it from the Wedding RSVP menu after editing the guest list.
 * (It also adds a checkbox column to Guests for any new event in Events.)
 */
function refreshReports() {
  forgetRemembered()
  ensurePlannerEvents()
  const list = loadGuestList(true)
  ensureEventColumns(readAllEvents())
  const answers = readAnswers()
  refreshSummary(list, answers)
  refreshAllGuests(list, answers)
}

/**
 * Everyone's answers, by guest id: the website's (RSVPs tab) and the ones you
 * typed in All Guests for planner-only events (kept in the Planner Event
 * Answers tab), together: { G001: { sangeet: 'yes', mehendi: 'no', email: … } }.
 */
function readAnswers() {
  const answers = byId(readTab(TAB.rsvps), 'guest_id')
  plannerAnswerRows().forEach((r) => {
    answers[r.guest_id] = answers[r.guest_id] || {}
    Object.keys(r).forEach((k) => {
      if (k !== 'guest_id' && k !== 'name' && r[k]) answers[r.guest_id]['planner:' + k] = r[k]
    })
  })
  return answers
}

/**
 * A guest's answer for one event: 'yes', 'no', 'waiting', or null when they
 * aren't invited to it (planner-only events: what you typed in All Guests).
 */
function answerFor(g, eventId, list, answers) {
  const a = answers[g.guestId] || {}
  if (list.plannerEvents.some((ev) => ev.event_id === eventId)) {
    return (g.plannerInvites || []).includes(eventId) ? a['planner:' + eventId] || 'waiting' : null
  }
  return g.invitedEvents.includes(eventId) ? a[eventId] || 'waiting' : null
}

/**
 * The Summary tab: headcount per event, copy-ready lists of emails and phone
 * numbers, and which invitations haven't responded yet.
 */
function refreshSummary(list, answers) {
  list = list || loadGuestList()
  answers = answers || readAnswers()
  const { people } = list
  const ss = SpreadsheetApp.getActive()
  const sheet = ss.getSheetByName(TAB.summary) || ss.insertSheet(TAB.summary, 0)
  const answerOf = (g, eventId) => (answers[g.guestId] || {})[eventId]
  const W = 8 // columns used
  const row = (...cells) => cells.concat(Array(W - cells.length).fill(''))
  const nameOf = eventNamer(list)

  // Every event (the website's and planner-only), in the Events tab's order.
  const counts = (guests, id) => {
    const said = guests.map((g) => answerFor(g, id, list, answers)).filter(Boolean)
    const yesGuests = guests.filter((g) => answerFor(g, id, list, answers) === 'yes')
    return {
      invited: said.length,
      yes: yesGuests.length,
      no: said.filter((a) => a === 'no').length,
      waiting: said.filter((a) => a !== 'yes' && a !== 'no').length,
      kids: yesGuests.filter((g) => g.underAge).length,
      drinkers: yesGuests.filter((g) => String(g.drinksAlcohol).toLowerCase() === 'yes').length,
    }
  }
  const rows = [row('Last updated', new Date()), row(), row('Event', 'Invited', 'Yes', 'No', 'Waiting', 'Yes: under age', 'Yes: drinks alcohol')]
  const bold = [3]
  list.allEventIds.forEach((id) => {
    const c = counts(people, id)
    rows.push(row(nameOf(id), c.invited, c.yes, c.no, c.waiting, c.kids, c.drinkers))
  })

  // The same, split by side (for sharing costs): one row per event and side.
  const sides = unique(people.map((g) => g.side || '(no side)')).sort((a, b) => a.localeCompare(b))
  rows.push(row())
  rows.push(row('By side', 'Invited', 'Yes', 'No', 'Waiting', 'Yes: under age', 'Yes: drinks alcohol'))
  bold.push(rows.length)
  list.allEventIds.forEach((id) => {
    sides.forEach((side) => {
      const c = counts(people.filter((g) => (g.side || '(no side)') === side), id)
      rows.push(row(`${nameOf(id)} · ${side}`, c.invited, c.yes, c.no, c.waiting, c.kids, c.drinkers))
    })
  })

  // Who's been reached out to (invited guests, not plus-ones), by side.
  const contactable = people.filter((g) => !g.isPlusOne)
  const labels = CONTACT_STATUSES.map((c) => c.label)
  const contactRow = (label, guests) => {
    const of = (l) => guests.filter((g) => (g.contacted || 'No') === l).length
    const other = guests.filter((g) => !labels.includes(g.contacted || 'No')).length
    return row(label, guests.length, ...labels.map(of), other)
  }
  rows.push(row())
  rows.push(row('Contacted (from your guest list)', 'Guests', ...labels, 'Other'))
  bold.push(rows.length)
  rows.push(contactRow('Everyone', contactable))
  sides.forEach((side) => rows.push(contactRow(side, contactable.filter((g) => (g.side || '(no side)') === side))))

  // Which hotel each guest is down for (from your guest list), by side.
  const hotelRow = (label, guests) => {
    const of = (l) => guests.filter((g) => hotelLabel(g.hotel) === l).length
    return row(label, guests.length, of('LBL'), of('LA'), of('Back-up Hotel'), of('Booked by Wedding Party'), guests.filter((g) => stayOf(g.hotel) === 'soon').length)
  }
  rows.push(row())
  rows.push(row('Hotel (from your guest list)', 'Guests', 'LBL', 'LA', 'Back-up Hotel', 'Booked by Wedding Party', 'Not decided (blank / No Hotel Link)'))
  bold.push(rows.length)
  rows.push(hotelRow('Everyone', contactable))
  sides.forEach((side) => rows.push(hotelRow(side, contactable.filter((g) => (g.side || '(no side)') === side))))

  // Copy-ready lists: everyone's emails or phones in one cell, separated by
  // commas, each only once (a family sharing an email shows it once).
  const coming = people.filter((g) => g.invitedEvents.some((id) => answerOf(g, id) === 'yes'))
  const collect = (guests, field) => unique(guests.map((g) => (answers[g.guestId] || {})[field]))
  const lists = [
    ['All emails', collect(people, 'email')],
    ['All phone numbers', collect(people, 'phone')],
    ['Emails of guests coming', collect(coming, 'email')],
    ['Phone numbers of guests coming', collect(coming, 'phone')],
  ]
  rows.push(row())
  rows.push(row('Copy-ready lists: click a cell in column B, copy it, and paste it into BCC or a group chat'))
  bold.push(rows.length)
  const firstList = rows.length + 1
  lists.forEach(([label, items]) => rows.push(row(`${label} (${items.length})`, items.join(', '))))

  // Invitations that haven't answered yet: no one on them has saved answers
  // (worked out per person, so renaming a household keeps it right).
  const responded = new Set(people.filter((g) => (answers[g.guestId] || {}).updated_at).map((g) => g.partyId)) // (an RSVP from the website)
  const invitations = {}
  people.filter((g) => g.invitedEvents.length).forEach((g) => (invitations[g.partyId] = g.partyName)) // (invited to something)
  const ids = Object.keys(invitations)
  const waiting = ids.filter((id) => !responded.has(id))
  rows.push(row())
  rows.push(row(`Invitations (the website’s events): ${ids.length} · responded: ${ids.length - waiting.length} · waiting: ${waiting.length}`))
  bold.push(rows.length)
  // Guests on hold (Backup List, Not Invited) aren't counted anywhere above.
  const held = list.held || []
  const heldCount = (code) => held.filter((g) => statusCode(g.inviteStatus) === code).length
  rows.push(row(`Not invited yet (not counted above): backup list ${heldCount('X')} · not invited ${heldCount('XX')}`))
  rows.push(row('Still waiting on:'))
  waiting.forEach((id) => rows.push(row(invitations[id])))

  sheet.clear()
  sheet.getRange(1, 1, rows.length, W).setValues(rows.map((r) => r.map(asText)))
  bold.forEach((r) => sheet.getRange(r, 1, 1, W).setFontWeight('bold'))
  // The lists stay on one line each (no tall rows); the whole list is still copied.
  sheet.getRange(firstList, 2, lists.length, 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.CLIP)
  sheet.setColumnWidth(1, 280)
  sheet.setColumnWidth(2, 360)
}

/**
 * The All Guests tab: one row per guest (and per plus-one spot), with their
 * side, group and sub-group, their answer for each event (yes / no / waiting, or "—"
 * if not invited), dietary restrictions, email, phone, and note. Filters you set on
 * it are kept when it refreshes.
 */
function refreshAllGuests(list, answers) {
  list = list || loadGuestList()
  answers = answers || readAnswers()
  const { people } = list
  const nameOf = eventNamer(list)
  const ss = SpreadsheetApp.getActive()
  const sheet = ss.getSheetByName(TAB.allGuests) || ss.insertSheet(TAB.allGuests, 1)

  const before = ['Name', 'Household', 'Side', 'Group', 'Sub-group', 'Invite status', 'Contacted'] // the columns before the events
  const header = before
    .concat(list.allEventIds.map(nameOf))
    .concat(['Hotel', 'Under age', 'Drinks alcohol', 'Hotel ID'])
    .concat(['Dietary', 'Email', 'Phone', 'Address', 'Note', 'Last updated', 'Guest ID'])
  // Everyone, guests on hold too (grey, with "—"), in the guest order (see compareGuests).
  const everyone = people.concat(list.held || []).sort(compareGuests)
  const rows = everyone.map((g) => {
    const a = answers[g.guestId] || {}
    let name = `${g.firstName} ${g.lastName}`.trim()
    if (g.isPlusOne) name = a.guest_name ? `${a.guest_name} (guest of ${g.hostName})` : `Guest of ${g.hostName}`
    const perEvent = list.allEventIds.map((id) => answerFor(g, id, list, answers) || '—')
    return [name, g.household, g.side, g.group, g.subGroup || '', g.inviteStatus || '', g.isPlusOne ? '' : g.contacted || 'No']
      .concat(perEvent)
      .concat([g.hotel || '', g.underAge ? 'yes' : '', g.drinksAlcohol || '', g.hotelId || ''])
      .concat([a.dietary || '', a.email || '', a.phone || '', a.address || '', a.note || '', a.updated_at || '', g.guestId])
  })
  const all = [header].concat(rows)

  // Remember any filter (e.g. Side = Bride), so it survives the refresh. Kept
  // by column title, so a column added in between doesn't move it.
  const criteria = {}
  const oldFilter = sheet.getFilter()
  if (oldFilter) {
    const r = oldFilter.getRange()
    const oldTitles = sheet.getRange(1, 1, 1, r.getLastColumn()).getDisplayValues()[0]
    for (let c = r.getColumn(); c <= r.getLastColumn(); c++) {
      const cr = oldFilter.getColumnFilterCriteria(c)
      if (cr) criteria[oldTitles[c - 1]] = cr.copy().build()
    }
    oldFilter.remove()
  }

  sheet.clear()
  const range = sheet.getRange(1, 1, all.length, header.length)
  range.setValues(all.map((r) => r.map(asText)))
  sheet.getRange(1, 1, 1, header.length).setFontWeight('bold')
  sheet.setFrozenRows(1)
  sheet.setFrozenColumns(1)

  // Colors for the answers: yes green, no red, waiting gray.
  const answerCells = sheet.getRange(2, before.length + 1, Math.max(rows.length, 1), Math.max(list.allEventIds.length, 1))
  // Planner-only events: yours to fill in (yes / no), with a dropdown. Kept
  // safe in the Planner Event Answers tab, so they survive every refresh.
  list.plannerEvents.forEach((ev) => {
    const col = before.length + 1 + list.allEventIds.indexOf(ev.event_id)
    sheet
      .getRange(1, col)
      .setBackground('#fff4c2')
      .setNote('Not on the website: type each guest’s answer here (yes / no). “—” = not invited (check their box in Guests).')
    sheet
      .getRange(2, col, Math.max(rows.length, 1), 1)
      .setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['yes', 'no', 'waiting', '—'], true).setAllowInvalid(true).build())
  })
  const rule = (text, background, color) =>
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(text).setBackground(background).setFontColor(color).setRanges([answerCells]).build()
  // Guests on hold: the whole row in light grey (this rule comes first, so it wins).
  const statusLetter = columnLetter(before.length)
  const onHoldRow = SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied(onHoldFormula(statusLetter))
    .setFontColor(ON_HOLD_GREY)
    .setRanges([sheet.getRange(2, 1, Math.max(rows.length, 1), header.length)])
    .build()
  const contactCells = sheet.getRange(2, before.indexOf('Contacted') + 1, Math.max(rows.length, 1), 1)
  sheet.setConditionalFormatRules([
    onHoldRow,
    rule('yes', '#d9f2e3', '#1b5e3a'),
    rule('no', '#fbe0de', '#8a2a22'),
    rule('waiting', '#f1f3f4', '#6b7280'),
    ...CONTACT_STATUSES.map((c) =>
      SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(c.label).setBackground(c.background).setFontColor(c.color).setRanges([contactCells]).build()
    ),
  ])

  const filter = range.createFilter()
  Object.keys(criteria).forEach((title) => {
    const c = header.indexOf(title) + 1
    if (c) filter.setColumnFilterCriteria(c, criteria[title])
  })
}

// ---------------------------------------------------------------------------
// The guest order (Guests and All Guests)
// ---------------------------------------------------------------------------
// 1. Invited first (A, B, O, or blank), then X: Backup List, then XX: Not Invited.
// 2. Within those, by side: Soneri, then Akhil (then any other side, then none).
// 3. Within a side, families together (households A→Z), then guests on their
//    own (by last name). A family keeps its own order from the Guests tab.
// All Guests is always in this order. The Guests tab is put in this order by
// the imports and by Wedding RSVP → Sort guests and refresh (never while
// you're typing, so rows don't jump around).

const SIDE_ORDER = ['soneri', 'akhil'] // (the start of the side's name, any capitals)

function guestSortKey(g) {
  const status = g.inviteStatus !== undefined ? g.inviteStatus : g.invite_status
  const code = statusCode(status)
  const tier = !isOnHold(status) ? 0 : code === 'XX' || /not invited/i.test(status || '') ? 2 : 1
  const side = String(g.side || '').trim().toLowerCase()
  const sideRank = !side ? 99 : SIDE_ORDER.findIndex((s) => side.startsWith(s))
  const household = String(g.household || '').trim().toLowerCase()
  const last = String(g.lastName !== undefined ? g.lastName : g.last_name || '').toLowerCase()
  const first = String(g.firstName !== undefined ? g.firstName : g.first_name || '').toLowerCase()
  return [
    tier,
    sideRank === -1 ? 50 : sideRank,
    side,
    household ? 0 : 1, // families first, then guests on their own
    household,
    household ? '' : last,
    household ? '' : first,
    g.order || 0,
    g.isPlusOne ? 1 : 0, // a plus-one right after their host
  ]
}

function compareGuests(a, b) {
  const x = guestSortKey(a)
  const y = guestSortKey(b)
  for (let i = 0; i < x.length; i++) {
    if (x[i] < y[i]) return -1
    if (x[i] > y[i]) return 1
  }
  return 0
}

/**
 * Puts the Guests tab's rows in the guest order (whole rows move: checkboxes,
 * passcodes and all). Does nothing if they already are.
 */
function sortGuestsTab() {
  const guests = readGuests()
  const rows = guestObjects(guests).map((g, order) => ({ ...g, order }))
  if (rows.length < 2) return
  const sorted = rows.slice().sort(compareGuests)
  if (sorted.every((g, i) => g.order === i)) return
  const sheet = guests.sheet
  const width = Math.max(sheet.getLastColumn(), guests.header.length)
  // A spare column holds each row's new place while Google sorts the rows by it.
  sheet.insertColumnAfter(width)
  const place = {}
  sorted.forEach((g, i) => (place[g.order] = i))
  sheet.getRange(2, width + 1, rows.length, 1).setValues(rows.map((g) => [place[g.order]]))
  sheet.getRange(2, 1, rows.length, width + 1).sort({ column: width + 1, ascending: true })
  sheet.deleteColumn(width + 1)
  forgetRemembered()
}

/** Wedding RSVP → Sort guests and refresh Summary and All Guests. */
function sortAndRefresh() {
  runFromMenu(() => {
    sortGuestsTab()
    refreshReports()
  })
}

/** Event id → its name in the Events tab. */
function eventNamer(list) {
  const names = {}
  list.events.concat(list.plannerEvents).forEach((ev) => (names[ev.event_id] = ev.name || ev.event_id))
  return (id) => names[id] || id
}

/**
 * One time: adds the planner-only events (Grah Shanti, Mehendi, Haldi) to the
 * top of the Events tab, and its planner_only column. If you delete one
 * later, it isn't added back.
 */
function ensurePlannerEvents() {
  const props = PropertiesService.getScriptProperties()
  if (props.getProperty('PLANNER_EVENTS_ADDED')) return
  const sheet = getTab(TAB.events)
  const header = ensureColumns(sheet, ['planner_only'])
  sheet
    .getRange(1, header.indexOf('planner_only') + 1)
    .setNote('yes = only in this Sheet (Guests checkbox + All Guests answers), never on the website, and not part of the passcodes.')
  const have = readAllEvents().map((ev) => ev.event_id)
  const rows = PLANNER_EVENTS.filter(([id]) => !have.includes(id)).map(([id, name]) =>
    header.map((h) => (h === 'event_id' ? id : h === 'name' ? name : h === 'planner_only' ? 'yes' : ''))
  )
  if (rows.length) {
    // At the top, right under the titles (they're the first events of the week).
    sheet.insertRowsBefore(2, rows.length)
    sheet.getRange(2, 1, rows.length, header.length).setValues(rows)
  }
  props.setProperty('PLANNER_EVENTS_ADDED', 'yes')
  forgetRemembered()
}

/** The Planner Event Answers tab's rows (made if needed): guest_id, name, one column per planner-only event. */
function plannerAnswerRows() {
  const ss = SpreadsheetApp.getActive()
  if (!ss.getSheetByName(TAB.plannerAnswers)) return []
  return readTab(TAB.plannerAnswers).filter((r) => r.guest_id)
}

/**
 * When you type in a planner-only event's column in All Guests, the answers
 * are saved in the Planner Event Answers tab (so a refresh never loses them),
 * and Summary catches up. Runs from onEdit.
 */
function savePlannerAnswers(range) {
  const sheet = range.getSheet()
  const list = loadGuestList()
  if (!list.plannerEvents.length) return
  const header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0]
  const idCol = header.indexOf('Guest ID')
  const nameOf = eventNamer(list)
  // The planner-only columns this edit touched.
  const touched = list.plannerEvents
    .map((ev) => ({ id: ev.event_id, col: header.indexOf(nameOf(ev.event_id)) + 1 }))
    .filter((c) => c.col >= range.getColumn() && c.col <= range.getLastColumn())
  const firstRow = Math.max(range.getRow(), 2)
  const lastRow = range.getRow() + range.getNumRows() - 1
  if (!touched.length || idCol === -1 || lastRow < firstRow) return
  const data = sheet.getRange(firstRow, 1, lastRow - firstRow + 1, header.length).getDisplayValues()

  const ss = SpreadsheetApp.getActive()
  const store = ss.getSheetByName(TAB.plannerAnswers) || ss.insertSheet(TAB.plannerAnswers)
  const storeHeader = ensureColumns(store, ['guest_id', 'name'].concat(list.plannerEvents.map((ev) => ev.event_id)))
  store.setFrozenRows(1)
  const saved = byId(plannerAnswerRows(), 'guest_id')
  const items = []
  data.forEach((r) => {
    const guestId = r[idCol]
    if (!guestId) return
    const item = Object.assign({}, saved[guestId] || {}, { guest_id: guestId, name: r[0] })
    touched.forEach((c) => {
      const typed = String(r[c.col - 1] || '').trim().toLowerCase()
      item[c.id] = typed === 'yes' || typed === 'no' ? typed : '' // (waiting, —, or blank: no answer yet)
    })
    items.push(item)
  })
  upsertRows(store, storeHeader, 'guest_id', items)
  refreshSummary(list)
}

/**
 * After an RSVP: rebuilds Summary and All Guests about a minute later, in the
 * background, so the guest doesn't wait for it. Several RSVPs close together
 * share one rebuild. (If background runs aren't allowed yet, it rebuilds
 * right away instead, like before.)
 */
function refreshSoon() {
  const cache = CacheService.getScriptCache()
  if (cache.get('refreshScheduled')) return
  try {
    ScriptApp.newTrigger('refreshFromTrigger').timeBased().after(60 * 1000).create()
    cache.put('refreshScheduled', 'yes', 10 * 60)
  } catch (err) {
    console.error(err)
    refreshReports()
  }
}

/** Runs about a minute after an RSVP (see refreshSoon). */
function refreshFromTrigger() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'refreshFromTrigger')
    .forEach((t) => ScriptApp.deleteTrigger(t))
  CacheService.getScriptCache().remove('refreshScheduled')
  refreshReports()
}

/** Adds a checkbox column to the Guests tab for any event that doesn't have one yet. */
function ensureEventColumns(events) {
  const sheet = getTab(TAB.guests)
  const header = guestHeader(sheet)
  events.forEach((ev, i) => {
    if (header.includes(ev.event_id)) return
    // In the Events tab's order: before the next event that has a column
    // (else before plus_one, else at the end).
    const next = events.slice(i + 1).map((e) => header.indexOf(e.event_id)).find((c) => c >= 0)
    const at = next !== undefined ? next : header.indexOf('plus_one')
    let col = header.filter(Boolean).length + 1
    if (at >= 0) {
      col = at + 1
      sheet.insertColumnBefore(col)
      header.splice(at, 0, ev.event_id)
    } else {
      header[col - 1] = ev.event_id
    }
    const cell = sheet.getRange(1, col)
    cell.setValue(ev.event_id).setFontWeight('bold').setNote(`Check if this person is invited to ${ev.name}.`)
    const cells = sheet.getRange(2, col, sheet.getMaxRows() - 1, 1)
    cells.clearDataValidations()
    cells.insertCheckboxes()
  })
}

/** Each value once, in the order first seen; blanks skipped. Emails ignore capitals. */
function unique(values) {
  const seen = new Set()
  const out = []
  values.forEach((v) => {
    const text = String(v || '').trim()
    const key = text.toLowerCase()
    if (!text || seen.has(key)) return
    seen.add(key)
    out.push(text)
  })
  return out
}

/** Adds a "Wedding RSVP" menu to the Sheet (Google runs this when the Sheet opens). */
function onOpen() {
  // The menu first, so it's always there even if the setup below is slow.
  SpreadsheetApp.getUi()
    .createMenu('Wedding RSVP')
    .addItem('Sort guests and refresh Summary and All Guests', 'sortAndRefresh')
    .addItem('Turn on speed-ups (one time)', 'turnOnSpeedUps')
    .addItem('Update dropdowns and colors', 'updateGuestsFormatting')
    .addItem('Add any missing columns and events', 'addMissingColumns')
    .addSeparator()
    .addSubMenu(
      SpreadsheetApp.getUi()
        .createMenu('Guest import')
        .addItem('1. Preview (changes nothing)', 'previewGuestImport')
        .addItem('2. Fresh start (backs up, then replaces everyone)', 'importFreshStart')
        .addItem('3. Update from guest list (keeps ids and RSVPs)', 'importUpdates')
        .addItem('4. Refresh "Check this" notes and passcodes in your guest list', 'refreshMasterChecks')
    )
    .addSeparator()
    .addItem('Switch to the new guest list (one time)', 'switchToNewGuestList')
    .addToUi()
  // (So new columns appear as soon as the Sheet is opened. Google stops this
  // after 30 seconds; Wedding RSVP → Add any missing columns and events
  // does the same with more time.)
  try {
    setUpColumns()
  } catch (err) {
    console.error(err)
  }
}

/** The planner-only events, and every column the Guests tab should have. Quick when nothing's missing. */
function setUpColumns() {
  ensurePlannerEvents()
  ensureEventColumns(readAllEvents())
  ensureBubbleColumns()
  ensureAdminColumns()
  syncPasscodes()
}

/** Wedding RSVP → Add any missing columns and events. */
function addMissingColumns() {
  runFromMenu((ui) => {
    setUpColumns()
    forgetRemembered()
    refreshReports()
    ui.alert('Done: every event and column is in place, and Summary and All Guests are up to date.')
  })
}

// ---------------------------------------------------------------------------
// Importing guests from your original guest list
// ---------------------------------------------------------------------------
// Wedding RSVP → Guest import:
//   1. Preview (changes nothing): the Import Preview tab shows every guest the
//      way they'd come in, and flags anything worth a second look.
//   2. Fresh start: saves a backup of Guests, RSVPs, Party Responses and Change
//      Log, then replaces everyone in Guests, clears the saved RSVPs, and
//      writes each guest's id into the original list's Guest ID column.
//   3. Update from guest list: after the first Fresh start, this is the one
//      to use. Matches everyone by Guest ID, shows what changed, and updates
//      the wedding sheet (adding new guests, and setting anyone removed from
//      your list to Not Invited). Keeps ids, RSVPs and planning columns.
// The original list's link is asked for each time (blank = the last one), and
// remembered in the script's private settings, never in this code: the
// website's code is public.

const MASTER_TAB = 'Wedding Guests Master'
// Where each thing is in the original list, found by its column's title (in
// any column, in any order). Titles are compared without capitals, spaces or
// punctuation ("Sub Group" = "sub-group"), but the whole title must match.
// The name is split before its last word: "Mary Ann Smith" → Mary Ann | Smith.
const MASTER_COLUMNS = {
  side: 'Soneri/Akhil',
  group: 'Group',
  'sub-group': 'Sub Group',
  name: 'Name',
  household: 'Household',
  invite_status: 'Invite Status',
}
// A 1 in these columns = invited to those events (by event_id). One column
// can stand for more than one event (Grah Shanti and Mehendi).
const MASTER_EVENTS = [
  { title: 'Grah Shanti/Family Mehendi', events: ['grah-shanti', 'mehendi'] },
  { title: 'Haldi', events: ['haldi'] },
  { title: 'Civil Ceremony', events: ['ceremony'] },
  { title: 'Sangeet', events: ['sangeet'] },
  { title: 'Indian Wedding', events: ['indian-wedding'] },
  { title: 'Reception', events: ['reception'] },
]
const MASTER_ID_TITLE = 'Guest ID' // the guest ids are written into this column
/** A title, compared loosely: "Sub-Group " → "subgroup". */
const titleKey = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '')
const PREVIEW_TAB = 'Import Preview'

/** Wedding RSVP → Guest import → 1. Preview (changes nothing). */
function previewGuestImport() {
  runFromMenu((ui) => {
    const ss = SpreadsheetApp.getActive()
    const file = openMaster(ui)
    if (!file) return
    const events = readAllEvents()
    const master = readMaster(file, events)
    const sheet = writePreview(ss, file, master, events)
    ss.setActiveSheet(sheet)
    const flagged = master.people.filter((p) => p.checks.length).length
    ui.alert(
      'Preview ready',
      `${master.people.length} guests found. Nothing has been changed.\n\n` +
        (flagged ? `${flagged} rows have something to check (yellow, in the last column).` : 'Nothing flagged.'),
      ui.ButtonSet.OK
    )
  })
}

/** Wedding RSVP → Guest import → 2. Fresh start. */
function importFreshStart() {
  runFromMenu((ui) => {
    const ss = SpreadsheetApp.getActive()
    const file = openMaster(ui)
    if (!file) return
    const events = readAllEvents()
    const master = readMaster(file, events, new Set()) // (RSVPs are cleared, so no one has RSVP'd yet)
    if (!master.people.length) throw new UserError(`No guests found in "${MASTER_TAB}".`)
    const guestsNow = readGuests().rows.length
    const rsvpsNow = Math.max(getTab(TAB.rsvps).getLastRow() - 1, 0)
    const answer = ui.alert(
      'Fresh start?',
      (rsvpsNow
        ? `⚠️ ${rsvpsNow} RSVP rows are saved from the website. To bring over changes from your guest list without losing them, Cancel and use "3. Update from guest list" instead.\n\n`
        : '') +
        'This will:\n' +
        '• save a copy of your Guests, RSVPs, Party Responses and Change Log tabs (named "Backup …")\n' +
        `• replace the ${guestsNow} rows in Guests with the ${master.people.length} guests from "${file.getName()}"\n` +
        `• clear the ${rsvpsNow} saved RSVP rows (anyone who already RSVP’d will need to again) and your planner-event answers\n` +
        '• start guest ids over from G0001, and log everyone out of the website\n' +
        `• write each guest’s id into the Guest ID column of "${MASTER_TAB}"\n\nContinue?`,
      ui.ButtonSet.OK_CANCEL
    )
    if (answer !== ui.Button.OK) return

    const lock = LockService.getScriptLock()
    lock.waitLock(30000)
    let backups
    try {
      backups = backUpTabs(ss)
      // Everyone starts over: ids from G0001, saved answers cleared, and
      // every saved login on guests' phones stops working (a new signing key).
      const ids = newGuestIds(master.people.length, true)
      ;[TAB.rsvps, TAB.responses, TAB.log, TAB.plannerAnswers].forEach((name) => {
        const sheet = ss.getSheetByName(name)
        if (sheet) clearBelowTitles(sheet)
      })
      PropertiesService.getScriptProperties().deleteProperty('TOKEN_SECRET') // (a new one is made on its own)
      writeGuestRows(master.people, ids, events, true)
      writeIdsBack(master, master.people.map((p, i) => [p.sheetRow, ids[i]]))
      writeContactsToMaster(master)
      writeChecksToMaster(master)
    } finally {
      lock.releaseLock()
    }
    finishImport()
    writePasscodesToMaster(master)
    ss.setActiveSheet(getTab(TAB.guests))
    ui.alert(
      'Done!',
      `${master.people.length} guests imported, and their ids and passcodes written into "${MASTER_TAB}".\n\n` +
        `Backups: ${backups.join(', ')} (delete them once you’re happy).\n\n` +
        'Next: check the Passcodes tab for each group’s passcode.',
      ui.ButtonSet.OK
    )
  })
}

/**
 * Wedding RSVP → Guest import → 3. Update from guest list. Compares every
 * mapped column (name, household, side, group, sub-group, invite status,
 * events) by Guest ID, lists what would change in the Import Preview tab,
 * and applies it only after you say OK. Also adds guests with no Guest ID
 * yet, and sets anyone whose Guest ID is no longer in the master list to
 * "XX: Not Invited". Guest ids, RSVPs, passcodes you typed, and your
 * planning columns stay as they are.
 */
function importUpdates() {
  runFromMenu((ui) => {
    const ss = SpreadsheetApp.getActive()
    const file = openMaster(ui)
    if (!file) return
    const events = readAllEvents()
    ensureAdminColumns(getTab(TAB.guests)) // (the contacted column, the first time)
    const master = readMaster(file, events)
    const plan = planUpdate(master, events)
    const sheet = writeUpdatePreview(ss, file, plan)
    ss.setActiveSheet(sheet)
    const total = plan.changed.length + plan.added.length + plan.removed.length
    if (!total) {
      // (The notes still catch up, in both sheets.)
      const filled = writeContactsToMaster(master)
      writeChecksToMaster(master)
      const refreshed = refreshGuestNotes(plan)
      const codes = writePasscodesToMaster(master)
      ui.alert(
        'Nothing to update',
        'The wedding sheet already matches your guest list. The "Check this" notes are up to date in both sheets' +
          (refreshed ? ` (${refreshed} in Guests just caught up).` : '.') +
          contactNote(filled, master) +
          passcodeNote(codes) +
          plan.warning,
        ui.ButtonSet.OK
      )
      return
    }
    const answer = ui.alert(
      'Apply these updates?',
      `${plan.changed.length} guests changed · ${plan.added.length} new · ${plan.removed.length} no longer in your list (→ XX: Not Invited).\n\n` +
        'The Import Preview tab lists every change. Guest ids, RSVPs and your planning columns stay as they are.' +
        plan.warning,
      ui.ButtonSet.OK_CANCEL
    )
    if (answer !== ui.Button.OK) return

    const lock = LockService.getScriptLock()
    lock.waitLock(30000)
    let filled = 0
    try {
      applyUpdate(plan, events)
      if (plan.added.length) {
        const ids = newGuestIds(plan.added.length)
        writeGuestRows(plan.added, ids, events, false)
        writeIdsBack(master, plan.added.map((p, i) => [p.sheetRow, ids[i]]))
      }
      filled = writeContactsToMaster(master)
      writeChecksToMaster(master)
    } finally {
      lock.releaseLock()
    }
    finishImport()
    const codes = writePasscodesToMaster(master) // (after finishImport: new guests' passcodes are made there)
    ss.setActiveSheet(getTab(TAB.guests))
    ui.alert('Done!', `Updated ${plan.changed.length}, added ${plan.added.length}, set ${plan.removed.length} to Not Invited.` + contactNote(filled, master) + passcodeNote(codes), ui.ButtonSet.OK)
  })
}

// The Guests tab columns that Update keeps in step with the master list.
const UPDATE_TEXT_FIELDS = ['first_name', 'last_name', 'household', 'side', 'group', 'sub-group', 'invite_status', 'contacted', 'hotel']

/**
 * What Update would do: { changed: [{ id, name, row, set: {column: value}, notes }],
 * added: [master people], removed: [{ id, name, row, from }], warning }.
 */
function planUpdate(master, events) {
  const guests = readGuests()
  const rows = guestObjects(guests)
  const byGuestId = {}
  rows.forEach((g, i) => g.guest_id && (byGuestId[g.guest_id] = { g, row: i + 2 }))
  const eventIds = [].concat(...MASTER_EVENTS.map((m) => m.events)).filter((id) => guests.header.includes(id))
  const nameOf = (id) => (events.find((ev) => ev.event_id === id) || {}).name || id
  const seen = {}
  const changed = []
  const added = []
  const unknownIds = []
  const twice = []
  const checksOnly = [] // rows where only the Check this note is out of date
  master.people.forEach((p) => {
    if (!p.existingId) return added.push(p)
    if (seen[p.existingId]) return twice.push(p.existingId)
    seen[p.existingId] = true
    const found = byGuestId[p.existingId]
    if (!found) return unknownIds.push(`${p.fullName} (${p.existingId})`)
    const g = found.g
    const set = {}
    const notes = []
    UPDATE_TEXT_FIELDS.forEach((f) => {
      const now = String(g[f] || '').trim()
      const next = String(p[f] || '').trim()
      if (now !== next) {
        set[f] = next
        notes.push(`${f}: ${now || '(blank)'} → ${next || '(blank)'}`)
      }
    })
    eventIds.forEach((id) => {
      const now = isYes(g[id])
      const next = p.events.includes(id)
      if (now !== next) {
        set[id] = next
        notes.push(`${next ? 'added to' : 'removed from'} ${nameOf(id)}`)
      }
    })
    if (notes.length) changed.push({ id: p.existingId, name: `${p.first_name} ${p.last_name}`.trim(), row: found.row, set, notes, checks: p.checks })
    else if (String(g.check_this || '').trim() !== p.checks.join(' · ')) checksOnly.push({ row: found.row, note: p.checks.join(' · ') })
  })
  // In the wedding sheet, but no longer in the master list.
  const removed = rows
    .map((g, i) => ({ g, row: i + 2 }))
    .filter(({ g }) => g.guest_id && !seen[g.guest_id] && statusCode(g.invite_status) !== 'XX')
    .map(({ g, row }) => ({ id: g.guest_id, name: `${g.first_name} ${g.last_name}`.trim(), row, from: g.invite_status }))
  let warning = ''
  if (unknownIds.length) warning += `\n\nIn your list with a Guest ID the wedding sheet doesn’t have (left alone): ${unknownIds.join(', ')}`
  if (twice.length) warning += `\n\nThe same Guest ID is on more than one row of your list (only the first is used): ${[...new Set(twice)].join(', ')}`
  return { changed, added, removed, checksOnly, warning, header: guests.header }
}

/** Writes the planned changes into the Guests tab, one column at a time. */
function applyUpdate(plan, events) {
  const sheet = getTab(TAB.guests)
  const header = guestHeader(sheet)
  const changes = plan.changed.map((c) => ({ row: c.row, set: c.set, note: (c.checks || []).join(' · ') }))
  plan.removed.forEach((r) =>
    changes.push({ row: r.row, set: { invite_status: INVITE_STATUSES.find((s) => s.code === 'XX').label }, note: 'No longer in your guest list: set to Not Invited' })
  )
  ;(plan.checksOnly || []).forEach((c) => changes.push({ row: c.row, set: {}, note: c.note }))
  if (!changes.length) return
  const lastRow = Math.max(...changes.map((c) => c.row))
  const columns = {}
  changes.forEach((c) => {
    Object.keys(c.set).forEach((h) => (columns[h] = true))
    columns.check_this = true
  })
  Object.keys(columns).forEach((h) => {
    const col = header.indexOf(h) + 1
    if (!col) return
    const range = sheet.getRange(2, col, lastRow - 1, 1)
    const values = range.getValues()
    changes.forEach((c) => {
      if (h === 'check_this') values[c.row - 2][0] = asText(c.note)
      else if (h in c.set) values[c.row - 2][0] = typeof c.set[h] === 'boolean' ? c.set[h] : asText(c.set[h])
    })
    range.clearDataValidations() // (dropdowns would refuse a new value; put back by formatGuestsTab)
    range.setValues(values)
  })
  // The event checkboxes, back on every row (clearing the dropdowns above took them off).
  events.forEach((ev) => {
    if (columns[ev.event_id] && header.includes(ev.event_id)) {
      sheet.getRange(2, header.indexOf(ev.event_id) + 1, sheet.getMaxRows() - 1, 1).insertCheckboxes()
    }
  })
  forgetRemembered()
}

/** The Import Preview tab, listing what Update would change. */
function writeUpdatePreview(ss, file, plan) {
  const sheet = ss.getSheetByName(PREVIEW_TAB) || ss.insertSheet(PREVIEW_TAB)
  const W = 4
  const line = (...cells) => cells.concat(Array(W - cells.length).fill(''))
  const rows = [
    line(`Update preview made ${Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'MMM d, h:mm a')}. Nothing has been changed yet.`),
    line(`From "${file.getName()}" → ${MASTER_TAB}, matched by Guest ID.`),
    line(`${plan.changed.length} guests changed · ${plan.added.length} new · ${plan.removed.length} no longer in your list`),
    line(),
    line('Guest ID', 'Name', 'What changes', 'Check this'),
  ]
  plan.changed.forEach((c) => rows.push(line(c.id, c.name, c.notes.join(' · '), (c.checks || []).join(' · '))))
  plan.added.forEach((p) => rows.push(line('(new)', `${p.first_name} ${p.last_name}`.trim(), `New guest: ${p.invite_status || 'no status'}`, p.checks.join(' · '))))
  plan.removed.forEach((r) => rows.push(line(r.id, r.name, `Not in your list any more: ${r.from || '(blank)'} → XX: Not Invited`, '')))
  sheet.clear()
  sheet.setConditionalFormatRules([])
  sheet.getRange(1, 1, rows.length, W).setValues(rows.map((r) => r.map(asText)))
  sheet.getRange(5, 1, 1, W).setFontWeight('bold').setBackground('#f1f3f4')
  sheet.setFrozenRows(5)
  sheet.setColumnWidth(1, 90)
  sheet.setColumnWidth(2, 200)
  sheet.setColumnWidth(3, 520)
  sheet.setColumnWidth(4, 360)
  return sheet
}

/** Wedding RSVP → Guest import → Add new guests only. */
function importNewGuests() {
  runFromMenu((ui) => {
    const ss = SpreadsheetApp.getActive()
    const file = openMaster(ui)
    if (!file) return
    const events = readAllEvents()
    const master = readMaster(file, events)
    const known = new Set(guestObjects(readGuests()).map((g) => g.guest_id).filter(Boolean))
    const fresh = master.people.filter((p) => !p.existingId)
    const gone = master.people.filter((p) => p.existingId && !known.has(p.existingId))
    const goneNote = gone.length
      ? `\n\n${gone.length} rows have a Guest ID that isn’t in the Guests tab (deleted?), and were left alone: ` +
        gone.map((p) => `${p.fullName} (${p.existingId})`).join(', ')
      : ''
    if (!fresh.length) {
      ui.alert('No new guests', `Every guest in "${MASTER_TAB}" already has a Guest ID.${goneNote}`, ui.ButtonSet.OK)
      return
    }
    const names = fresh.slice(0, 15).map((p) => p.fullName).join(', ') + (fresh.length > 15 ? `, and ${fresh.length - 15} more` : '')
    const answer = ui.alert(`Add ${fresh.length} new guests?`, names + goneNote, ui.ButtonSet.OK_CANCEL)
    if (answer !== ui.Button.OK) return

    const lock = LockService.getScriptLock()
    lock.waitLock(30000)
    try {
      const ids = newGuestIds(fresh.length)
      writeGuestRows(fresh, ids, events, false)
      writeIdsBack(master, fresh.map((p, i) => [p.sheetRow, ids[i]]))
    } finally {
      lock.releaseLock()
    }
    finishImport()
    ss.setActiveSheet(getTab(TAB.guests))
    ui.alert('Done!', `${fresh.length} guests added at the bottom of the Guests tab.`, ui.ButtonSet.OK)
  })
}

/** Wedding RSVP → Update dropdowns and colors (e.g. after adding a new group). */
function updateGuestsFormatting() {
  runFromMenu(() => formatGuestsTab())
}

/** Runs a menu item, showing any problem in a popup instead of a red error bar. */
function runFromMenu(fn) {
  const ui = SpreadsheetApp.getUi()
  try {
    fn(ui)
  } catch (err) {
    console.error(err)
    ui.alert(err instanceof UserError ? err.message : 'Something went wrong: ' + err.message)
  }
}

// Opening another sheet needs this permission (the rest of the script only
// uses this Sheet). Google asks for it the first time, if it hasn't yet.
const OTHER_SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets'

/** Run this from the Apps Script editor (▶ Run) if the import says it doesn't have permission. */
function allowGuestImport() {
  ScriptApp.requireScopes(ScriptApp.AuthMode.FULL, [OTHER_SHEETS_SCOPE])
  console.log('All set: the guest import can open your guest list now.')
}

/** Asks for the original guest list's link (blank = the last one) and opens it. */
function openMaster(ui) {
  ScriptApp.requireScopes(ScriptApp.AuthMode.FULL, [OTHER_SHEETS_SCOPE]) // (shows Google's permission box if needed)
  const props = PropertiesService.getScriptProperties()
  const saved = props.getProperty('MASTER_SHEET_URL') || ''
  let savedName = ''
  try {
    savedName = saved ? SpreadsheetApp.openByUrl(saved).getName() : ''
  } catch (err) {
    savedName = ''
  }
  const reply = ui.prompt(
    'Your original guest list',
    `Paste the link to the Google Sheet with the "${MASTER_TAB}" tab.` +
      (savedName ? `\n\nOr leave it blank to use "${savedName}" again.` : ''),
    ui.ButtonSet.OK_CANCEL
  )
  if (reply.getSelectedButton() !== ui.Button.OK) return null
  const url = reply.getResponseText().trim() || (savedName ? saved : '')
  if (!url) throw new UserError('Please paste the link to your original guest list.')
  let file
  try {
    file = SpreadsheetApp.openByUrl(url)
  } catch (err) {
    throw new UserError(
      'That link didn’t open. Copy it from the address bar of your guest list, and check this Google account can open it.\n\n' +
        `(Google said: ${err.message})`
    )
  }
  if (file.getId() === SpreadsheetApp.getActive().getId()) {
    throw new UserError('That’s the link to this wedding Sheet. Paste the link to your original guest list instead.')
  }
  props.setProperty('MASTER_SHEET_URL', url)
  return file
}

/**
 * The original list's guests: one per row with a name (in the Name column), each with
 * first_name, last_name, side, group, sub-group, invite_status, events (ids),
 * existingId (their Guest ID cell), sheetRow, fullName, and checks (things to
 * look at).
 */
function readMaster(file, events, rsvpd) {
  rsvpd = rsvpd || readRsvpdIds() // (guest ids that have RSVP'd on the website)
  const tab = file.getSheetByName(MASTER_TAB)
  if (!tab) throw new UserError(`"${file.getName()}" has no tab called "${MASTER_TAB}".`)
  const data = tab.getDataRange().getDisplayValues()
  // The titles row: the first (of the top 20) with an "Invite Status" title.
  const statusKey = titleKey(MASTER_COLUMNS.invite_status)
  const titleIndex = data.findIndex((r, i) => i < 20 && r.some((t) => titleKey(t) === statusKey))
  if (titleIndex === -1) {
    throw new UserError(`Couldn’t find a column titled "${MASTER_COLUMNS.invite_status}" in the top rows of "${MASTER_TAB}".`)
  }
  const titles = data[titleIndex].map((t) => String(t).trim())
  // Each column by its title. A missing or doubled title stops here, so
  // nothing is read from (or written into) the wrong column.
  const missing = []
  const doubled = []
  const find = (title) => {
    const at = titles.map((t, i) => (titleKey(t) === titleKey(title) ? i : -1)).filter((i) => i >= 0)
    if (!at.length) missing.push(`"${title}"`)
    if (at.length > 1) doubled.push(`"${title}" (columns ${at.map((i) => columnLetter(i + 1)).join(', ')})`)
    return at[0]
  }
  const at = Object.fromEntries(Object.keys(MASTER_COLUMNS).map((k) => [k, find(MASTER_COLUMNS[k])]))
  const eventCols = MASTER_EVENTS.map((m) => ({ title: m.title, events: m.events, col: find(m.title) }))
  const idCol = find(MASTER_ID_TITLE)
  if (missing.length || doubled.length) {
    throw new UserError(
      `Some columns in "${MASTER_TAB}" (titles in row ${titleIndex + 1}) couldn’t be matched, so nothing was changed.\n\n` +
        (missing.length ? `No column titled: ${missing.join(', ')}.\n` : '') +
        (doubled.length ? `More than one column titled: ${doubled.join(', ')}.\n` : '') +
        `\nThe titles found were: ${titles.filter(Boolean).map((t) => `"${t}"`).join(', ')}.\n\n` +
        'Fix the title in your guest list (capitals, spaces and punctuation don’t matter), or tell whoever looks after the script.'
    )
  }
  const eventIds = events.map((ev) => ev.event_id)
  const mappedIds = [].concat(...MASTER_EVENTS.map((m) => m.events))
  mappedIds.forEach((id) => {
    if (!eventIds.includes(id)) throw new UserError(`The Events tab has no event "${id}".`)
  })

  const cell = (r, col) => String(r[col] || '').trim()
  const contactCol = titles.findIndex((t) => /^contacted$/i.test(t)) // (-1 until it's added)
  const hotelCol = titles.findIndex((t) => /^hotel$/i.test(t)) // (found by its title; -1 if there isn't one)
  const people = []
  data.forEach((r, i) => {
    if (i <= titleIndex) return
    const fullName = cell(r, at.name).replace(/\s+/g, ' ')
    if (!fullName) return
    const words = fullName.split(' ')
    const last = words.length > 1 ? words.pop() : '' // (one word: a first name, no last name)
    const typed = cell(r, at.invite_status)
    const known = INVITE_STATUSES.find((s) => s.code === statusCode(typed))
    people.push({
      sheetRow: i + 1,
      fullName,
      first_name: words.join(' '),
      last_name: last,
      household: cell(r, at.household),
      side: cell(r, at.side),
      group: cell(r, at.group),
      'sub-group': cell(r, at['sub-group']),
      invite_status: known ? known.label : typed, // (the dropdown's exact wording)
      knownStatus: !!known,
      events: [].concat(
        ...eventCols.filter((m) => /^(1(\.0+)?|true)$/i.test(cell(r, m.col))).map((m) => m.events)
      ),
      existingId: String(r[idCol] || '').trim(),
      contactTyped: contactCol < 0 ? '' : String(r[contactCol] || '').trim(),
      hotelTyped: hotelCol < 0 ? '' : String(r[hotelCol] || '').trim(),
    })
    const p = people[people.length - 1]
    const label = contactLabel(p.contactTyped)
    p.contactKnown = label !== null
    p.contacted = label === null ? p.contactTyped : rsvpd.has(p.existingId) ? RSVPD : label
    const hotel = hotelLabel(p.hotelTyped)
    p.hotelKnown = hotel !== null
    p.hotel = hotel === null ? p.hotelTyped : hotel
  })

  // Things worth a second look.
  // Same name: compared the way the website compares them (capitals, extra
  // spaces, accents, dashes and punctuation ignored), so the note names the
  // other rows: they can look different from this one.
  const sameName = {}
  people.forEach((p) => {
    const key = normalize(p.fullName)
    ;(sameName[key] = sameName[key] || []).push(p)
  })
  // The website's events (A: All Events / B: Some Events are about these).
  const mapped = [].concat(...MASTER_EVENTS.map((m) => m.events))
  const siteIds = events.filter((ev) => !isPlannerOnly(ev) && mapped.includes(ev.event_id)).map((ev) => ev.event_id)
  // Each household's hotel: blank cells follow the family's filled-in value
  // (and get it in the wedding sheet too); two different filled-in values
  // disagree. Only guests on the website count (like the website: not on
  // hold, and invited to at least one of its events).
  const onWebsiteRow = (p) => !isOnHold(p.invite_status) && p.events.some((id) => siteIds.includes(id))
  const homeKey = (p) => p.household.toLowerCase().replace(/\s+/g, ' ')
  const hotelsByHome = {}
  const labelByHome = {}
  people.forEach((p) => {
    if (!p.household || !onWebsiteRow(p) || !p.hotelTyped) return
    ;(hotelsByHome[homeKey(p)] = hotelsByHome[homeKey(p)] || new Set()).add(stayOf(p.hotel))
    labelByHome[homeKey(p)] = labelByHome[homeKey(p)] || p.hotel
  })
  people.forEach((p) => {
    const home = p.household && onWebsiteRow(p) ? hotelsByHome[homeKey(p)] : null
    if (!p.hotelTyped && home && home.size === 1) p.hotel = labelByHome[homeKey(p)] // (blank: the family's)
  })
  const shown = { lbl: 'LBL', la: 'LA', backup: 'Back-up Hotel', booked: 'Booked by Wedding Party', soon: 'No Hotel Link or another value' }
  people.forEach((p) => {
    const onSite = p.events.filter((id) => siteIds.includes(id)).length
    const checks = []
    const code = statusCode(p.invite_status)
    if (!p.last_name) checks.push('No last name: they can’t log in without one')
    if (p.fullName.split(' ').length > 2) checks.push('Check where the last name starts')
    if (/[&+/,]|\band\b/i.test(p.fullName)) checks.push('Looks like more than one person')
    if (/[0-9()"]/.test(p.fullName)) checks.push('Has numbers or symbols (ignored when guests type their name)')
    if (!p.side) checks.push('No side (needed to split counts and costs by side)')
    if (!p.invite_status) checks.push('No invite status (counts as invited)')
    else if (!p.knownStatus) checks.push('Unknown invite status (counts as invited)')
    if (!p.hotelKnown) checks.push(`Unknown hotel value “${p.hotelTyped}” (pick LBL, LA, Back-up Hotel, Booked by Wedding Party or No Hotel Link): shows “coming soon”`)
    const homeHotels = p.household && onWebsiteRow(p) ? hotelsByHome[homeKey(p)] : null
    if (homeHotels && homeHotels.size > 1) {
      checks.push(`Household’s hotel values don’t match (${[...homeHotels].map((h) => shown[h]).join(', ')}): the family sees “coming soon” until they do`)
    }
    if (!p.contactKnown) checks.push(`Unknown Contacted value “${p.contactTyped}” (pick No, Contacted, Followed up or RSVP’d)`)
    if (!isOnHold(p.invite_status) && !onSite) {
      checks.push(p.events.length ? 'Only planner-only events: can’t log in or be seen on the website (even in their family)' : 'Invited, but to no events: can’t log in or be seen on the website (even in their family)')
    }
    if (code === 'A' && onSite < siteIds.length) checks.push('All Events, but not every website event has a 1')
    if (code === 'B' && onSite === siteIds.length) checks.push('Some Events, but every website event has a 1')
    const others = sameName[normalize(p.fullName)].filter((o) => o !== p)
    if (others.length) {
      const where = others.map((o) => `row ${o.sheetRow}${o.fullName !== p.fullName ? ` (“${o.fullName}”)` : ''}`).join(', ')
      const bothOnSite = !isOnHold(p.invite_status) && others.some((o) => !isOnHold(o.invite_status))
      checks.push(
        bothOnSite
          ? `Same name as ${where} of your guest list (they’ll be asked which is them; check it isn’t the same person twice)`
          : `Same name as ${where} of your guest list (one is on hold; check it isn’t the same person twice)`
      )
    }
    p.checks = checks
  })
  return { file, tab, data, titleRow: titleIndex + 1, titles, idCol, at, eventCols, contactCol, people }
}

/** Fills the Import Preview tab (made if needed) and returns it. */
function writePreview(ss, file, master, events) {
  const sheet = ss.getSheetByName(PREVIEW_TAB) || ss.insertSheet(PREVIEW_TAB)
  const mapped = [].concat(...MASTER_EVENTS.map((m) => m.events))
  const eventIds = events.map((ev) => ev.event_id).filter((id) => mapped.includes(id)) // (in the Events tab's order)
  const nameOf = (id) => (events.find((ev) => ev.event_id === id) || {}).name || id
  const title = (col) => `${columnLetter(col + 1)} “${master.titles[col] || ''}”`
  const header = ['Row in your list', 'Name in your list', 'first_name', 'last_name', 'household', 'side', 'group', 'sub-group', 'invite_status']
    .concat(eventIds, ['Check this'])
  const W = header.length
  const line = (text) => [text].concat(Array(W - 1).fill(''))

  const invited = master.people.filter((p) => !isOnHold(p.invite_status))
  const byStatus = INVITE_STATUSES.map((s) => `${s.label}: ${master.people.filter((p) => statusCode(p.invite_status) === s.code).length}`)
  const other = master.people.filter((p) => !p.knownStatus).length
  const withId = master.people.filter((p) => p.existingId).length
  const top = [
    line(`Preview made ${Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'MMM d, h:mm a')}. Nothing has been changed.`),
    line(`Reading: "${file.getName()}" → ${MASTER_TAB} (titles in row ${master.titleRow}). Guest ids go into ${columnLetter(master.idCol + 1)} “${master.titles[master.idCol]}”.`),
    line(
      `Columns: ${title(master.at.name)} → first_name + last_name · ${title(master.at.side)} → side · ` +
        `${title(master.at.group)} → group · ${title(master.at['sub-group'])} → sub-group · ` +
        `${title(master.at.household)} → household · ${title(master.at.invite_status)} → invite_status · ` +
        master.eventCols.map((m) => `${title(m.col)} → ${m.events.map(nameOf).join(' + ')}`).join(' · ')
    ),
    line(`${master.people.length} guests · ${byStatus.join(' · ')}${other ? ` · blank or other: ${other}` : ''}`),
    line(
      'Invited (not counting backup list / not invited): ' +
        eventIds.map((id) => `${nameOf(id)} ${invited.filter((p) => p.events.includes(id)).length}`).join(' · ')
    ),
    line(
      `Fresh start would replace the ${readGuests().rows.length} rows now in Guests and clear ${Math.max(getTab(TAB.rsvps).getLastRow() - 1, 0)} saved RSVP rows.` +
        (withId ? ` ${withId} rows already have a Guest ID (Fresh start gives them new ones; Add new guests only skips them).` : '')
    ),
    line(''),
    header,
  ]
  const rows = master.people.map((p) =>
    [p.sheetRow, p.fullName, p.first_name, p.last_name, p.household, p.side, p.group, p['sub-group'], p.invite_status]
      .concat(eventIds.map((id) => (p.events.includes(id) ? '✓' : '')))
      .concat([p.checks.join(' · ')])
  )
  const all = top.concat(rows)

  sheet.clear()
  sheet.setConditionalFormatRules([])
  sheet.getRange(1, 1, all.length, W).setValues(all.map((r) => r.map(asText)))
  sheet.getRange(1, 1, top.length - 2, 1).setWrapStrategy(SpreadsheetApp.WrapStrategy.OVERFLOW)
  sheet.getRange(top.length, 1, 1, W).setFontWeight('bold').setBackground('#f1f3f4')
  sheet.setFrozenRows(top.length)
  const first = top.length + 1
  if (rows.length) {
    const body = sheet.getRange(first, 1, rows.length, W)
    const statusLetter = columnLetter(header.indexOf('invite_status') + 1)
    const statusCells = sheet.getRange(first, header.indexOf('invite_status') + 1, rows.length, 1)
    const checkCells = sheet.getRange(first, W, rows.length, 1)
    sheet.setConditionalFormatRules(
      INVITE_STATUSES.map((s) =>
        SpreadsheetApp.newConditionalFormatRule().whenTextStartsWith(s.code + ':').setBackground(s.background).setFontColor(s.color).setRanges([statusCells]).build()
      ).concat([
        SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(onHoldFormula(statusLetter).replace(/2\b/g, String(first))).setFontColor(ON_HOLD_GREY).setRanges([body]).build(),
        SpreadsheetApp.newConditionalFormatRule().whenCellNotEmpty().setBackground('#fff4c2').setRanges([checkCells]).build(),
      ])
    )
    sheet.getRange(first, header.indexOf(eventIds[0]) + 1, rows.length, eventIds.length).setHorizontalAlignment('center')
  }
  sheet.autoResizeColumns(1, W - 1)
  sheet.setColumnWidth(W, 420)
  return sheet
}

/**
 * Writes guests into the Guests tab with the given ids: from row 2 after
 * clearing it (replace), or below the last guest. Adds the invite_status
 * column (after sub-group) and any missing event columns first.
 */
function writeGuestRows(people, ids, events, replace) {
  const sheet = getTab(TAB.guests)
  ensureStatusColumn(sheet)
  ensureEventColumns(events)
  ensureAdminColumns(sheet)
  const { header, rows } = readGuests()
  const eventIds = events.map((ev) => ev.event_id)
  if (replace && sheet.getMaxRows() > 1) sheet.getRange(2, 1, sheet.getMaxRows() - 1, header.length).clearContent()
  const start = replace ? 2 : rows.length + 2
  const needed = start + people.length + 50 // (and some empty rows below)
  if (sheet.getMaxRows() < needed) sheet.insertRowsAfter(sheet.getMaxRows(), needed - sheet.getMaxRows())
  const values = people.map((p, i) =>
    header.map((h) => {
      if (eventIds.includes(h)) return p.events.includes(h)
      if (h === 'plus_one' || h === 'under_age') return false
      if (h === 'guest_id') return ids[i]
      if (h === 'check_this') return asText((p.checks || []).join(' · '))
      if (['first_name', 'last_name', 'household', 'side', 'group', 'sub-group', 'invite_status', 'contacted', 'hotel'].includes(h)) return asText(p[h] || '')
      return ''
    })
  )
  if (values.length) {
    // Any dropdowns already on these rows would refuse values that aren't in
    // them, so they're taken off first; formatGuestsTab puts dropdowns back
    // with the imported values, and the checkboxes go back just below.
    const range = sheet.getRange(start, 1, values.length, header.length)
    range.clearDataValidations()
    range.setValues(values)
  }
  // Checkboxes all the way down (new rows too), and grey ids.
  const below = sheet.getMaxRows() - 1
  eventIds.concat(['plus_one']).forEach((h) => {
    if (header.includes(h)) sheet.getRange(2, header.indexOf(h) + 1, below, 1).insertCheckboxes()
  })
  // (The planning columns' checkbox and dropdown, on new rows too.)
  Object.keys(ADMIN_COLUMNS).forEach((h) => {
    if (header.includes(h)) adminColumnFormat(h, sheet.getRange(2, header.indexOf(h) + 1, below, 1))
  })
  sheet.getRange(2, header.indexOf('guest_id') + 1, below, 1).setFontColor(AUTO_GREY)
}

/** Adds the invite_status column right after sub-group, if it isn't there yet. */
function ensureStatusColumn(sheet) {
  const header = guestHeader(sheet)
  if (header.includes('invite_status')) return
  const after = header.indexOf('sub-group') + 1 // (column number; 0 = not found)
  let col = header.filter(Boolean).length + 1
  if (after) {
    sheet.insertColumnAfter(after)
    col = after + 1
  }
  sheet
    .getRange(1, col)
    .setValue('invite_status')
    .setFontWeight('bold')
    .setNote(
      'A: All Events, B: Some Events, O: Invited, Won’t Attend: invited (they can log in).\n\n' +
        'X: Backup List, XX: Not Invited: not invited yet. Their row turns light grey, they can’t log in, and they aren’t counted. ' +
        'Change it to A or B to invite them (check their event boxes too).'
    )
}

/**
 * The Guests tab's dropdowns and colors: side, group and sub-group offer the
 * values already in use (you can still type a new one), invite_status offers
 * the five statuses; each status has its color, and rows on hold are grey.
 */
function formatGuestsTab() {
  const sheet = getTab(TAB.guests)
  const { header } = readGuests()
  const below = Math.max(sheet.getMaxRows() - 1, 1)
  const col = (h) => header.indexOf(h) + 1
  const values = sheet.getRange(2, 1, below, header.length).getDisplayValues()
  ;['side', 'group', 'sub-group'].forEach((h) => {
    if (!col(h)) return
    const range = sheet.getRange(2, col(h), below, 1)
    const options = unique(values.map((r) => r[col(h) - 1])).sort((a, b) => a.localeCompare(b))
    if (!options.length) return range.clearDataValidations()
    range.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(options, true).setAllowInvalid(true).build())
  })
  const rules = []
  // Notes from the guest import: yellow until you clear them.
  if (col('check_this')) {
    rules.push(
      SpreadsheetApp.newConditionalFormatRule()
        .whenCellNotEmpty()
        .setBackground('#fff4c2')
        .setFontColor('#5c4600')
        .setRanges([sheet.getRange(2, col('check_this'), below, 1)])
        .build()
    )
    sheet.setColumnWidth(col('check_this'), 320)
  }
  if (col('invite_status')) {
    const statusCells = sheet.getRange(2, col('invite_status'), below, 1)
    statusCells.setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(INVITE_STATUSES.map((s) => s.label), true).setAllowInvalid(false).build()
    )
    INVITE_STATUSES.forEach((s) =>
      rules.push(
        SpreadsheetApp.newConditionalFormatRule().whenTextStartsWith(s.code + ':').setBackground(s.background).setFontColor(s.color).setRanges([statusCells]).build()
      )
    )
    rules.push(
      SpreadsheetApp.newConditionalFormatRule()
        .whenFormulaSatisfied(onHoldFormula(columnLetter(col('invite_status'))))
        .setFontColor(ON_HOLD_GREY)
        .setRanges([sheet.getRange(2, 1, below, header.length)])
        .build()
    )
  }
  // The hotel dropdown, put back every time (a column added by hand next to
  // contacted copies that one's dropdown instead).
  if (col('hotel')) adminColumnFormat('hotel', sheet.getRange(2, col('hotel'), below, 1))
  if (col('contacted')) {
    const cells = sheet.getRange(2, col('contacted'), below, 1)
    adminColumnFormat('contacted', cells)
    CONTACT_STATUSES.forEach((c) =>
      rules.push(SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(c.label).setBackground(c.background).setFontColor(c.color).setRanges([cells]).build())
    )
  }
  Object.keys(BUBBLE_COLUMNS).forEach((h) => col(h) && rules.push(bubbleRule(sheet, col(h))))
  sheet.setConditionalFormatRules(rules)
}

/** After an import: passcodes, dropdowns and colors, Summary and All Guests. */
function finishImport() {
  forgetRemembered()
  sortGuestsTab()
  loadGuestList(true) // fills in passcodes
  formatGuestsTab()
  refreshReports()
}

/** Guest number → its id: 1 → G0001. */
function guestIdFor(n) {
  return 'G' + String(n).padStart(4, '0')
}

/**
 * New guest ids (G0001, G0002, …), after the highest one ever given out, or
 * from G0001 (restart: a Fresh start, which also logs everyone out so an old
 * login can never open a new guest's invitation).
 */
function newGuestIds(count, restart) {
  const props = PropertiesService.getScriptProperties()
  if (restart) {
    const ids = []
    for (let i = 1; i <= count; i++) ids.push(guestIdFor(i))
    props.setProperty('LAST_GUEST_ID', String(count))
    return ids
  }
  const inGuests = guestObjects(readGuests()).map((g) => g.guest_id)
  const saved = getTab(TAB.rsvps).getLastRow() > 1 ? readTab(TAB.rsvps).map((r) => r.guest_id) : []
  let next = inGuests.concat(saved).reduce((max, id) => {
    const m = String(id).match(/^G(\d+)/)
    return m ? Math.max(max, Number(m[1])) : max
  }, Number(props.getProperty('LAST_GUEST_ID') || 0))
  const ids = []
  for (let i = 0; i < count; i++) ids.push(guestIdFor(++next))
  props.setProperty('LAST_GUEST_ID', String(next))
  return ids
}

// The column in your original list where each guest's "Check this" notes go
// (found by its title; added after your last titled column if it isn't there).
const MASTER_CHECK_TITLE = 'Check this'

/**
 * Writes each guest's notes (the same as check_this in Guests) into the
 * original list's "Check this" column, so whoever looks after those guests
 * can fix them there. Worked out from the list itself, so a fixed row's note
 * clears the next time this runs. Only that column is written.
 */
function writeChecksToMaster(master) {
  const tab = master.tab
  const titleRow = master.titleRow
  const titles = masterTitlesNow(master) // (read fresh: the Contacted column may have just been added)
  let col = titles.findIndex((t) => /^check\s*this$/i.test(String(t).trim())) + 1
  if (!col) {
    let lastTitled = titles.length
    while (lastTitled > 0 && !String(titles[lastTitled - 1]).trim()) lastTitled--
    col = Math.max(lastTitled, master.idCol + 1) + 1
    if (col > tab.getMaxColumns()) tab.insertColumnsAfter(tab.getMaxColumns(), col - tab.getMaxColumns())
    tab.getRange(titleRow, col).setValue(MASTER_CHECK_TITLE).setFontWeight('bold')
    tab.getRange(titleRow, col).setNote('Filled in by the wedding RSVP sheet’s guest import: things to fix for this guest. It clears on its own once fixed (next import or refresh).')
    // Yellow while a note is there (set up once, the first time).
    const cells = tab.getRange(titleRow + 1, col, Math.max(tab.getMaxRows() - titleRow, 1), 1)
    tab.setConditionalFormatRules(
      tab.getConditionalFormatRules().concat([
        SpreadsheetApp.newConditionalFormatRule().whenCellNotEmpty().setBackground('#fff4c2').setFontColor('#5c4600').setRanges([cells]).build(),
      ])
    )
    tab.setColumnWidth(col, 320)
  }
  const last = master.data.length
  if (last <= titleRow) return
  const byRow = {}
  master.people.forEach((p) => (byRow[p.sheetRow] = p.checks.join(' · ')))
  const values = []
  for (let row = titleRow + 1; row <= last; row++) values.push([asText(byRow[row] || '')])
  tab.getRange(titleRow + 1, col, values.length, 1).setValues(values)
}


/**
 * Rewrites only the Guests tab's check_this cells that are out of date (for
 * guests whose own details didn't change, so Update has nothing else to do
 * for them). Returns how many it rewrote.
 */
function refreshGuestNotes(plan) {
  const rows = plan.checksOnly || []
  if (!rows.length) return 0
  const sheet = getTab(TAB.guests)
  const col = guestHeader(sheet).indexOf('check_this') + 1
  if (!col) return 0
  const lastRow = Math.max(...rows.map((c) => c.row))
  const range = sheet.getRange(2, col, lastRow - 1, 1)
  const values = range.getValues()
  rows.forEach((c) => (values[c.row - 2][0] = asText(c.note)))
  range.setValues(values)
  return rows.length
}

/** Guest ids with a saved RSVP from the website (anyone on an invitation that answered). */
function readRsvpdIds() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(TAB.rsvps)
  if (!sheet) return new Set()
  return new Set(readRsvps().rows.filter((r) => r.updated_at && r.guest_id).map((r) => r.guest_id))
}

const MASTER_CONTACT_TITLE = 'Contacted'
const MASTER_PASSCODE_TITLE = 'Passcode'

/** For the alerts: how many passcodes changed in your guest list. */
function passcodeNote(n) {
  return `\n\nPasscodes in your guest list: ${n ? `${n} filled in or changed` : 'already up to date'}.`
}

/**
 * The "Passcode" column of your guest list: each guest's passcode, copied
 * from the Guests tab by Guest ID (blank for guests who can't log in: on
 * hold, or no website events). Added the first time between "Check this" and
 * "Contacted" (or next to whichever is there). Only cells that differ are
 * written. Returns how many changed.
 */
function writePasscodesToMaster(master) {
  const tab = master.tab
  const titleRow = master.titleRow
  let titles = masterTitlesNow(master)
  const at = (re) => titles.findIndex((t) => re.test(t)) + 1
  let col = at(/^passcode$/i)
  if (!col) {
    const marks = [at(/^check\s*this$/i), at(/^contacted$/i)].filter(Boolean)
    let after = marks.length ? Math.min(...marks) : 0
    if (!after) {
      after = titles.length
      while (after > 0 && !titles[after - 1]) after--
    }
    tab.insertColumnAfter(after)
    col = after + 1
    const cells = tab.getRange(titleRow + 1, col, Math.max(tab.getMaxRows() - titleRow, 1), 1)
    cells.clearDataValidations() // (a new column copies the one to its left)
    cells.clearContent()
    cells.setNumberFormat('@')
    tab
      .getRange(titleRow, col)
      .setValue(MASTER_PASSCODE_TITLE)
      .setFontWeight('bold')
      .setNote('Filled in by the wedding RSVP sheet: the passcode this guest logs in with on the website (with their first and last name). Blank = they can’t log in yet (backup list, not invited, or no website events). Updated on each Update; don’t type here.')
    tab.setColumnWidth(col, 110)
    titles = masterTitlesNow(master)
  }
  const last = tab.getLastRow()
  if (last <= titleRow) return 0
  const n = last - titleRow
  const ids = tab.getRange(titleRow + 1, master.idCol + 1, n, 1).getDisplayValues()
  const now = tab.getRange(titleRow + 1, col, n, 1).getDisplayValues()
  const codes = {}
  const list = loadGuestList(true) // (fresh: the passcodes as they are right now)
  list.people.forEach((g) => !g.isPlusOne && g.invitedEvents.length && (codes[g.guestId] = g.passcode || ''))
  const pairs = []
  ids.forEach((r, i) => {
    const id = String(r[0] || '').trim()
    const want = id ? codes[id] || '' : ''
    if (String(now[i][0] || '') !== want) pairs.push([titleRow + 1 + i, want])
  })
  let i = 0
  while (i < pairs.length) {
    let j = i
    while (j + 1 < pairs.length && pairs[j + 1][0] === pairs[j][0] + 1) j++
    const run = pairs.slice(i, j + 1)
    tab.getRange(run[0][0], col, run.length, 1).setValues(run.map((p) => [asText(p[1])]))
    i = j + 1
  }
  return pairs.length
}

/** The titles row of your guest list as it is right now (columns may have been added since it was read). */
function masterTitlesNow(master) {
  return master.tab.getRange(master.titleRow, 1, 1, master.tab.getMaxColumns()).getDisplayValues()[0].map((t) => String(t).trim())
}

/** For the Update's alert: how many "Contacted" cells were filled in your guest list. */
function contactNote(filled, master) {
  const blank = master.people.filter((p) => p.contactKnown && !p.contactTyped).length
  return `\n\n"Contacted" in your guest list: ${filled} cells filled in (${blank} were blank → No; the rest RSVP’d).`
}

/**
 * The "Contacted" column of your guest list (added after the last column the
 * first time, with its dropdown and colors). Fills blanks with No and marks
 * guests who've RSVP'd on the website, changing only the cells that differ
 * (so a parent typing at the same moment elsewhere isn't overwritten).
 */
function writeContactsToMaster(master) {
  const tab = master.tab
  const titleRow = master.titleRow
  const titles = masterTitlesNow(master) // (read fresh: the Check this column may have just been added)
  let col = titles.findIndex((t) => /^contacted$/i.test(String(t).trim())) + 1
  const below = Math.max(tab.getMaxRows() - titleRow, 1)
  if (!col) {
    let last = titles.length
    while (last > 0 && !String(titles[last - 1]).trim()) last--
    col = last + 1
    if (col > tab.getMaxColumns()) tab.insertColumnsAfter(tab.getMaxColumns(), col - tab.getMaxColumns())
    tab.getRange(titleRow, col).setValue(MASTER_CONTACT_TITLE).setFontWeight('bold')
    tab
      .getRange(titleRow, col)
      .setNote('Has someone from the wedding party reached out to invite this guest? Pick No, Contacted or Followed up. RSVP’d is filled in on its own once they RSVP on the website. The wedding RSVP sheet copies this on each Update.')
    const cells = tab.getRange(titleRow + 1, col, below, 1)
    cells.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(CONTACT_STATUSES.map((c) => c.label), true).setAllowInvalid(false).build())
    tab.setConditionalFormatRules(
      tab
        .getConditionalFormatRules()
        .concat(CONTACT_STATUSES.map((c) => SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(c.label).setBackground(c.background).setFontColor(c.color).setRanges([cells]).build()))
    )
    tab.setColumnWidth(col, 120)
  }
  const pairs = master.people.filter((p) => p.contactKnown && p.contacted !== p.contactTyped).map((p) => [p.sheetRow, p.contacted])
  pairs.sort((a, b) => a[0] - b[0])
  let i = 0
  while (i < pairs.length) {
    let j = i
    while (j + 1 < pairs.length && pairs[j + 1][0] === pairs[j][0] + 1) j++
    const run = pairs.slice(i, j + 1)
    tab.getRange(run[0][0], col, run.length, 1).setValues(run.map((p) => [p[1]]))
    i = j + 1
  }
  SpreadsheetApp.flush() // (written now, before anything else can stop the run)
  return pairs.length
}
/** Wedding RSVP → Guest import → 4. Refresh "Check this" notes in your guest list. */
function refreshMasterChecks() {
  runFromMenu((ui) => {
    const file = openMaster(ui)
    if (!file) return
    const events = readAllEvents()
    const master = readMaster(file, events)
    writeChecksToMaster(master)
    const refreshed = refreshGuestNotes(planUpdate(master, events))
    const codes = writePasscodesToMaster(master)
    const flagged = master.people.filter((p) => p.checks.length).length
    ui.alert(
      'Done',
      `"${MASTER_TAB}" now shows a "Check this" note on ${flagged} guests (and none on the rest)` +
        (refreshed ? `, and ${refreshed} notes in the Guests tab caught up.` : '. The Guests tab’s notes already matched.') +
        passcodeNote(codes) +
        '\n\nNothing else was changed.',
      ui.ButtonSet.OK
    )
  })
}

/** Writes guest ids into the original list's Guest ID column: [[row, id], …].
 *  Only those cells change (rows next to each other are written together). */
function writeIdsBack(master, pairs) {
  const sorted = pairs.slice().sort((a, b) => a[0] - b[0])
  let i = 0
  while (i < sorted.length) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1][0] === sorted[j][0] + 1) j++
    const run = sorted.slice(i, j + 1)
    master.tab.getRange(run[0][0], master.idCol + 1, run.length, 1).setValues(run.map((p) => [p[1]]))
    i = j + 1
  }
}

/** Copies Guests, RSVPs, Party Responses and Change Log to "Backup <date> …" tabs; returns their names. */
function backUpTabs(ss) {
  const stamp = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'MMM d h.mma')
  return [TAB.guests, TAB.rsvps, TAB.responses, TAB.log, TAB.plannerAnswers].filter((name) => ss.getSheetByName(name)).map((name) => {
    const copy = getTab(name).copyTo(ss)
    let newName = `Backup ${stamp} ${name}`
    for (let n = 2; ss.getSheetByName(newName); n++) newName = `Backup ${stamp} ${name} ${n}`
    copy.setName(newName)
    copy.setTabColor('#9aa0a6')
    return newName
  })
}

/** Empties a tab below its title row. */
function clearBelowTitles(sheet) {
  if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, Math.max(sheet.getLastColumn(), 1)).clearContent()
}

// ---------------------------------------------------------------------------
// Setting up the tabs
// ---------------------------------------------------------------------------

const SAMPLE_EVENTS = [
  ['ceremony', 'Intimate Ceremony', 'April 9', 'Morning', 'TBD', 'TBD', 'TBD', 'TBD', 'Placeholder description.'],
  ['sangeet', 'Welcome Night / Sangeet', 'April 9', 'Evening', 'TBD', 'TBD', 'TBD', 'TBD', 'Placeholder description.'],
  ['indian-wedding', 'Indian Wedding', 'April 10', 'Morning', 'TBD', 'TBD', 'TBD', 'TBD', 'Placeholder description.'],
  ['reception', 'Cocktail Hour + Reception', 'April 10', 'Evening', 'TBD', 'TBD', 'TBD', 'TBD', 'Placeholder description.'],
]

// SAMPLE guests to test with — replace them with your real guest list.
// first, last, household, side, group, { events they're invited to }, plus_one
// Two "Priya Shah"s let you test the "which one is you?" popup; Sam Rivera is
// invited only to April 10's events.
const SAMPLE_GUESTS = [
  ['Priya', 'Shah', 'Shah family', 'Bride', "Mom's side", ['ceremony', 'sangeet', 'indian-wedding', 'reception'], false],
  ['Rohan', 'Shah', 'Shah family', 'Bride', "Mom's side", ['ceremony', 'sangeet', 'indian-wedding', 'reception'], false],
  ['Priya', 'Shah', '', 'Groom', 'College friends', ['sangeet', 'reception'], true],
  ['Jordan', 'Lee', 'Lee family', 'Groom', "Dad's side", ['sangeet', 'indian-wedding', 'reception'], false],
  ['Sam', 'Lee', 'Lee family', 'Groom', "Dad's side", ['sangeet', 'indian-wedding', 'reception'], false],
  ['Max', 'Lee', 'Lee family', 'Groom', "Dad's side", ['sangeet', 'indian-wedding'], false],
  ['Sam', 'Rivera', '', 'Bride', 'Work friends', ['indian-wedding', 'reception'], true],
]

/**
 * Creates any missing tabs with their headers (and SAMPLE rows in Settings,
 * Events, and Guests to test with). Safe to run again: it never changes a
 * tab that already exists.
 */
function setup() {
  const ss = SpreadsheetApp.getActive()
  const samples = { Events: SAMPLE_EVENTS } // (passcodes: see the Passcodes tab, made by syncPasscodes)

  Object.keys(HEADERS).forEach((name) => {
    if (ss.getSheetByName(name)) return
    const sheet = ss.insertSheet(name)
    // Your tabs are plain text, so Sheets won't turn "April 9" into a date
    // or drop the leading zero from a passcode like "0412".
    if (samples[name]) sheet.getRange(1, 1, sheet.getMaxRows(), HEADERS[name].length).setNumberFormat('@')
    sheet.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]]).setFontWeight('bold')
    sheet.setFrozenRows(1)
    const rows = samples[name]
    if (rows) sheet.getRange(2, 1, rows.length, rows[0].length).setValues(rows)
  })
  if (!ss.getSheetByName(TAB.guests)) createGuestsTab(ss)

  // Remove the blank starter tab Google creates, if it's still empty.
  const starter = ss.getSheetByName('Sheet1')
  if (starter && starter.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(starter)

  refreshReports() // creates the Summary and All Guests tabs (first in the list)
  secret() // creates the private signing key if it doesn't exist yet
  console.log('Setup done. Tabs: ' + ss.getSheets().map((s) => s.getName()).join(', '))
}

/** The Guests tab: headers with notes, checkbox columns, and the sample guests. */
function createGuestsTab(ss) {
  const events = readTab(TAB.events).filter((ev) => ev.event_id)
  const eventIds = events.map((ev) => ev.event_id)
  const header = GUEST_COLUMNS_BEFORE.concat(eventIds, GUEST_COLUMNS_AFTER)
  const sheet = ss.insertSheet(TAB.guests, 0)
  const rowsBelow = sheet.getMaxRows() - 1
  const col = (name) => header.indexOf(name) + 1

  sheet.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold')
  sheet.setFrozenRows(1)
  // Names and labels stay plain text (so Sheets never turns one into a date).
  sheet.getRange(2, 1, rowsBelow, GUEST_COLUMNS_BEFORE.length).setNumberFormat('@')
  eventIds.concat(['plus_one']).forEach((name) => sheet.getRange(2, col(name), rowsBelow, 1).insertCheckboxes())
  sheet.getRange(2, col('guest_id'), rowsBelow, 1).setFontColor('#9aa0a6')

  // Hover over a column title to see these.
  const notes = {
    first_name: 'Their first name, as they would type it to find their invitation.',
    last_name: 'Their last name.',
    household:
      'Leave blank if they are invited on their own.\n\nFor a family or couple, give everyone the exact same household name (e.g. "Shah family"): they become one invitation, and any of them can RSVP for everyone.\n\nGuests only see this name if two guests share the same name, to pick the right invitation.',
    side: 'Private (never shown to guests): e.g. Bride, Groom, Both.',
    group: "Private (never shown to guests): e.g. Mom's side, College friends.",
    'sub-group': 'Private (never shown to guests): a smaller group within the group.',
    plus_one: 'Check if this person may bring a guest. Their RSVP gets a "Your guest" spot.',
    guest_id: "Filled in automatically. Don't change it.",
  }
  events.forEach((ev) => (notes[ev.event_id] = `Check if this person is invited to ${ev.name}.`))
  Object.keys(notes).forEach((name) => sheet.getRange(1, col(name)).setNote(notes[name]))

  const rows = SAMPLE_GUESTS.map(([first, last, household, side, group, invitedTo, plusOne]) =>
    [first, last, household, side, group, '', ''].concat(eventIds.map((id) => invitedTo.includes(id)), [plusOne, ''])
  )
  sheet.getRange(2, 1, rows.length, header.length).setValues(rows)
  sheet.autoResizeColumns(1, header.length)
  ensureGuestIds()
}

/**
 * One time: moves from the old guest list (a Parties tab plus a Guests tab
 * with party ids) to the new one (just Guests, with households and
 * checkboxes). Nothing is deleted: the old tabs are renamed "Old …".
 */
function switchToNewGuestList() {
  const ss = SpreadsheetApp.getActive()
  // From the Sheet's menu, it asks first. Run from the Apps Script editor
  // (choose switchToNewGuestList next to ▶ Run), there's no Sheet to show a
  // question in, so it just goes ahead and reports in the log below.
  let ui = null
  try {
    ui = SpreadsheetApp.getUi()
  } catch (err) {
    ui = null
  }
  const tell = (message) => (ui ? ui.alert(message) : console.log(message))
  const guests = ss.getSheetByName(TAB.guests)
  const header = guests ? guests.getRange(1, 1, 1, Math.max(guests.getLastColumn(), 1)).getDisplayValues()[0] : []
  if (guests && !header.includes('party_id')) {
    tell('Your Guests tab already uses the new layout.')
    return
  }
  if (ui) {
    const answer = ui.alert(
      'Switch to the new guest list?',
      'Your Guests, Parties, RSVPs, and Party Responses tabs will be renamed with "Old" in front (nothing is deleted), and a new Guests tab with sample guests will be created.',
      ui.ButtonSet.OK_CANCEL
    )
    if (answer !== ui.Button.OK) return
  }
  ;['Guests', 'Parties', 'RSVPs', 'Party Responses'].forEach((name) => {
    const sheet = ss.getSheetByName(name)
    if (!sheet) return
    let newName = 'Old ' + name
    for (let n = 2; ss.getSheetByName(newName); n++) newName = `Old ${name} ${n}`
    sheet.setName(newName)
  })
  setup()
  ss.setActiveSheet(ss.getSheetByName(TAB.guests))
  tell('Done! Your new Guests tab has sample guests to try. Hover over a column title to see what goes in it.')
}

/** Tries a search and a passcode check; results appear in the log. */
function tryItOut() {
  const found = searchGuests('priya shah')
  console.log('Search "priya shah" →', JSON.stringify(found.matches))
  const guest = loadGuestList().people.find((g) => g.guestId === found.matches[0].guestId)
  const result = verifyCode(guest.guestId, guest.passcode)
  console.log('Right passcode → invitation:', result.party.partyName,
    '| guests:', result.party.guests.map((g) => g.firstName || '(plus-one)').join(', '),
    '| events:', result.party.events.map((e) => e.name).join(', '))
  try {
    verifyCode(found.matches[0].guestId, 'wrong')
  } catch (err) {
    console.log('Wrong passcode →', err.message)
  }
}
