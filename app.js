import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendEmailVerification, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, addDoc, deleteDoc, updateDoc, collection, query, where,
  getDocs, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig, ALLOWED_SUFFIXES } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let me = null, profile = null, checkins = [], aiReasons = {}, unsubs = [];

function toast(msg) { const t = $("toast"); t.textContent = msg; t.hidden = false; setTimeout(() => (t.hidden = true), 3500); }
function show(ids) { ["auth", "verify", "tab-profile", "tab-nearby", "tab-requests"].forEach((i) => ($(i).hidden = !ids.includes(i))); }
function tab(name) { show(["tab-" + name]); }
document.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => tab(b.dataset.tab)));
const schoolOk = (e) => ALLOWED_SUFFIXES.some((s) => e.toLowerCase().endsWith(s));

$("signup").onclick = async () => {
  const e = $("email").value.trim(), p = $("password").value;
  if (!schoolOk(e)) return toast("Please use your school e-mail (" + ALLOWED_SUFFIXES.join(", ") + ")");
  try { const c = await createUserWithEmailAndPassword(auth, e, p); await sendEmailVerification(c.user); toast("Verification e-mail sent"); }
  catch (x) { toast(x.message); }
};
$("login").onclick = async () => {
  try { await signInWithEmailAndPassword(auth, $("email").value.trim(), $("password").value); } catch (x) { toast("Login failed: " + x.code); }
};
$("logout").onclick = () => signOut(auth);
$("resend").onclick = async () => { await sendEmailVerification(auth.currentUser); toast("Sent again"); };
$("checkVerified").onclick = async () => { await auth.currentUser.reload(); location.reload(); };

onAuthStateChanged(auth, async (u) => {
  unsubs.forEach((f) => f()); unsubs = []; me = u;
  $("nav").hidden = !u;
  if (!u) return show(["auth"]);
  if (!u.emailVerified) return show(["verify"]);
  const s = await getDoc(doc(db, "users", u.uid));
  profile = s.exists() ? s.data() : null;
  if (!profile) { show(["tab-profile"]); toast("Complete your profile first"); } else { fillProfile(); tab("nearby"); }
  startListeners();
});

function fillProfile() {
  $("pName").value = profile?.name || ""; $("pDept").value = profile?.dept || "";
  $("pCourses").value = (profile?.courses || []).join(", ");
  getDoc(doc(db, "users", me.uid, "private", "contact")).then((c) => ($("pContact").value = c.exists() ? c.data().contact : ""));
}
$("saveProfile").onclick = async () => {
  const name = $("pName").value.trim(), dept = $("pDept").value.trim();
  const courses = $("pCourses").value.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 12);
  const contact = $("pContact").value.trim();
  if (!name || !dept || !contact) return toast("Name, department and contact are required");
  await setDoc(doc(db, "users", me.uid), { name: name.slice(0, 40), dept: dept.slice(0, 60), courses, ratingSum: profile?.ratingSum || 0, ratingCount: profile?.ratingCount || 0 });
  await setDoc(doc(db, "users", me.uid, "private", "contact"), { contact: contact.slice(0, 80) });
  profile = (await getDoc(doc(db, "users", me.uid))).data(); toast("Saved"); tab("nearby");
};

// ---------- check-in ----------
$("checkin").onclick = async () => {
  if (!profile) return toast("Complete your profile first");
  const place = $("cPlace").value.trim(), course = $("cCourse").value.trim();
  if (!place || !course) return toast("Enter place and course");
  const mins = +$("cMinutes").value;
  await setDoc(doc(db, "checkins", me.uid), { uid: me.uid, name: profile.name, dept: profile.dept, place: place.slice(0, 60), course: course.slice(0, 60),
    createdAt: Date.now(), expiresAt: Date.now() + mins * 60000 });
  toast("You are checked in");
};
$("checkout").onclick = async () => { await deleteDoc(doc(db, "checkins", me.uid)); toast("Session ended"); };

function startListeners() {
  unsubs.push(onSnapshot(query(collection(db, "checkins"), where("expiresAt", ">", Date.now())), (s) => {
    checkins = s.docs.map((d) => d.data()); $("checkout").hidden = !checkins.some((c) => c.uid === me.uid); renderList();
  }));
  unsubs.push(onSnapshot(query(collection(db, "requests"), where("toUid", "==", me.uid)), (s) => renderIncoming(s.docs.map((d) => ({ id: d.id, ...d.data() })))));
  unsubs.push(onSnapshot(query(collection(db, "requests"), where("fromUid", "==", me.uid)), (s) => renderOutgoing(s.docs.map((d) => ({ id: d.id, ...d.data() })))));
}
["fCourse", "fPlace"].forEach((i) => ($(i).oninput = renderList));

function renderList() {
  const fc = $("fCourse").value.toLowerCase(), fp = $("fPlace").value.toLowerCase();
  let rows = checkins.filter((c) => c.uid !== me.uid && c.expiresAt > Date.now() && c.course.toLowerCase().includes(fc) && c.place.toLowerCase().includes(fp));
  rows.sort((a, b) => (aiReasons[b.uid] ? 1 : 0) - (aiReasons[a.uid] ? 1 : 0));
  $("list").innerHTML = rows.length ? rows.map((c) => `<div class="item"><b>${esc(c.name)}</b> <span class="muted">${esc(c.dept)}</span><br>
    <span class="tag">${esc(c.course)}</span><span class="tag">📍 ${esc(c.place)}</span><span class="muted small">until ${new Date(c.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
    ${aiReasons[c.uid] ? `<div class="why">✨ ${esc(aiReasons[c.uid])}</div>` : ""}
    <div class="row"><button data-req="${esc(c.uid)}">Send request</button><button class="bad" data-rep="${esc(c.uid)}">Report</button></div></div>`).join("")
    : '<p class="muted">Nobody matches right now. Try removing filters or check in yourself!</p>';
  $("list").querySelectorAll("[data-req]").forEach((b) => (b.onclick = () => sendRequest(b.dataset.req)));
  $("list").querySelectorAll("[data-rep]").forEach((b) => (b.onclick = () => report(b.dataset.rep)));
}

async function sendRequest(toUid) {
  const c = checkins.find((x) => x.uid === toUid); if (!c || !profile) return;
  try {
    await setDoc(doc(db, "requests", me.uid + "_" + toUid), { fromUid: me.uid, toUid, fromName: profile.name, toName: c.name, course: c.course, place: c.place,
      status: "pending", createdAt: Date.now(), rated: false });
    toast("Request sent");
  } catch (e) { toast("Could not send: " + e.code); }
}
async function report(uid) {
  const reason = prompt("Why are you reporting this user?"); if (!reason) return;
  await addDoc(collection(db, "reports"), { reporter: me.uid, target: uid, reason: reason.slice(0, 300), at: Date.now() }); toast("Report sent. Thank you.");
}

// ---------- requests ----------
function renderIncoming(rows) {
  $("incoming").innerHTML = rows.length ? rows.map((r) => `<div class="item"><b>${esc(r.fromName)}</b> wants to study <span class="tag">${esc(r.course)}</span> at ${esc(r.place)}
   <div>${r.status === "pending" ? `<div class="row"><button class="ok" data-acc="${r.id}">Accept</button><button class="bad" data-dec="${r.id}">Decline</button></div>` : `<span class="tag">${esc(r.status)}</span>`}</div>
   ${r.status === "accepted" ? `<div class="contact" data-c="${esc(r.fromUid)}"></div>${rateHtml(r, r.fromUid)}` : ""}</div>`).join("") : '<p class="muted">No incoming requests.</p>';
  bindRequests($("incoming"));
}
function renderOutgoing(rows) {
  $("outgoing").innerHTML = rows.length ? rows.map((r) => `<div class="item">To <b>${esc(r.toName)}</b> – <span class="tag">${esc(r.course)}</span> <span class="tag">${esc(r.status)}</span>
   ${r.status === "accepted" ? `<div class="contact" data-c="${esc(r.toUid)}"></div>${rateHtml(r, r.toUid)}` : ""}</div>`).join("") : '<p class="muted">No sent requests.</p>';
  bindRequests($("outgoing"));
}
const rateHtml = (r, other) => `<div class="row"><select data-rate="${other}" data-rid="${r.id}"><option value="">Rate after studying…</option><option>5</option><option>4</option><option>3</option><option>2</option><option>1</option></select></div>`;
function bindRequests(root) {
  root.querySelectorAll("[data-acc]").forEach((b) => (b.onclick = () => updateDoc(doc(db, "requests", b.dataset.acc), { status: "accepted" })));
  root.querySelectorAll("[data-dec]").forEach((b) => (b.onclick = () => updateDoc(doc(db, "requests", b.dataset.dec), { status: "declined" })));
  root.querySelectorAll(".contact").forEach(async (el) => {
    try { const c = await getDoc(doc(db, "users", el.dataset.c, "private", "contact")); el.innerHTML = c.exists() ? "📞 Contact: <b>" + esc(c.data().contact) + "</b>" : ""; } catch { el.textContent = ""; }
  });
  root.querySelectorAll("[data-rate]").forEach((s) => (s.onchange = async () => {
    if (!s.value) return;
    try { await setDoc(doc(db, "ratings", me.uid + "_" + s.dataset.rate + "_" + s.dataset.rid), { from: me.uid, to: s.dataset.rate, value: +s.value, at: Date.now() }); toast("Thanks for rating"); } catch { toast("Already rated or not allowed"); }
  }));
}

// ---------- AI ----------
async function callAI(path, body) {
  const token = await auth.currentUser.getIdToken();
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error("AI " + r.status);
  return r.json();
}
$("aiSuggest").onclick = async () => {
  const cands = checkins.filter((c) => c.uid !== me.uid && c.expiresAt > Date.now()).slice(0, 20);
  if (!cands.length) return toast("No one to suggest yet");
  $("aiSuggest").disabled = true;
  try {
    const out = await callAI("/api/suggest", { me: { dept: profile.dept, courses: profile.courses }, candidates: cands.map((c) => ({ id: c.uid, dept: c.dept, course: c.course, place: c.place })) });
    aiReasons = {}; (out.suggestions || []).forEach((s) => (aiReasons[s.id] = s.reason)); renderList();
  } catch { toast("AI is unavailable, showing the normal list"); }
  $("aiSuggest").disabled = false;
};
$("planBtn").onclick = async () => {
  const course = $("planCourse").value.trim(); if (!course) return toast("Enter a course/topic");
  $("planBtn").disabled = true;
  try {
    const o = await callAI("/api/plan", { course, minutes: +$("planMin").value });
    $("planOut").hidden = false;
    $("planOut").textContent = "PLAN\n" + (o.plan || []).map((p, i) => `${i + 1}. ${p}`).join("\n") + "\n\nPRACTICE QUESTIONS\n" + (o.questions || []).map((q, i) => `${i + 1}. ${q}`).join("\n");
  } catch { toast("AI is unavailable right now"); }
  $("planBtn").disabled = false;
};
