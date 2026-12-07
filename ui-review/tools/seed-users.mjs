import { writeFileSync } from 'node:fs';
import { open, newSession } from './db.mjs';
const db = open();
const addNewcomer = (name, email, startInvite) => {
	if (startInvite) db.prepare('insert into invites (email, created_at) values (?, ?)').run(email, Date.now());
	return Number(db.prepare('insert into users (google_sub, email, name, created_at) values (?, ?, ?, ?)').run(`sub-${email}`, email, name, Date.now()).lastInsertRowid);
};
const jordan = addNewcomer('Jordan', 'jordan@example.com', true);
const robin = addNewcomer('Robin', 'robin@example.com', true);
writeFileSync('/tmp/uitools/users.json', JSON.stringify({ jordan: { id: jordan, token: newSession(db, jordan) }, robin: { id: robin, token: newSession(db, robin) } }, null, 2));
console.log('ok', jordan, robin);
