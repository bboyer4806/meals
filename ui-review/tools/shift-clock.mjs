// Screenshot-only: moves the server's clock to FAKE_NOW so "today" is a chosen weekday.
const target = Date.parse(process.env.FAKE_NOW);
if (Number.isNaN(target)) throw new Error('FAKE_NOW must be an ISO date');
const offset = target - Date.now();
const RealDate = Date;
class ShiftedDate extends RealDate {
	constructor(...args) {
		if (args.length === 0) super(RealDate.now() + offset);
		else super(...args);
	}
	static now() {
		return RealDate.now() + offset;
	}
}
globalThis.Date = ShiftedDate;
