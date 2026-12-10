function isleap(y/*:number*/)/*:boolean*/ {
	return (y % 4 === 0) && (y % 100 !== 0 || y % 400 === 0);
}
function monthdays(y/*:number*/, m/*:number*/)/*:number*/ {
	if(m === 2) return isleap(y) ? 29 : 28;
	if(m === 4 || m === 6 || m === 9 || m === 11) return 30;
	return 31;
}
function valid_date(y/*:number*/, m/*:number*/, d/*:number*/)/*:boolean*/ {
	return m >= 1 && m <= 12 && d >= 1 && d <= monthdays(y, m);
}
function days_before_year(y/*:number*/)/*:number*/ {
	var y1 = y - 1;
	return 365 * y1 + Math.floor(y1 / 4) - Math.floor(y1 / 100) + Math.floor(y1 / 400);
}
function day_of_year(y/*:number*/, m/*:number*/, d/*:number*/)/*:number*/ {
	var days = d;
	for(var i = 1; i < m; ++i) days += monthdays(y, i);
	return days;
}
function date_to_serial(y/*:number*/, m/*:number*/, d/*:number*/, H/*:number*/, M/*:number*/, S/*:number*/, u/*:number*/)/*:number*/ {
	if(!valid_date(y, m, d)) return NaN;
	var days = days_before_year(y) - days_before_year(1900) + day_of_year(y, m, d);
	if(days < 0) ++days;
	if(days >= 60) ++days;
	return days + ((((H * 60 + M) * 60 + S) * 1000) + (u || 0)) / 86400000;
}
function parse_date_code(v/*:number*/,opts/*:?any*/,b2/*:?boolean*/) {
	if(v > 2958465 || v < 0) return null;
	var date = (v|0), time = Math.floor(86400 * (v - date)), dow=0;
	var dout=[];
	var out={D:date, T:time, u:86400*(v-date)-time,y:0,m:0,d:0,H:0,M:0,S:0,q:0};
	if(Math.abs(out.u) < 1e-6) out.u = 0;
	if(opts && opts.date1904) date += 1462;
	if(out.u > 0.9999) {
		out.u = 0;
		if(++time == 86400) { out.T = time = 0; ++date; ++out.D; }
	}
	if(date === 60) {dout = b2 ? [1317,10,29] : [1900,2,29]; dow=3;}
	else if(date === 0) {dout = b2 ? [1317,8,29] : [1900,1,0]; dow=6;}
	else {
		if(date > 60) --date;
		/* 1 = Jan 1 1900 in Gregorian */
		var d = new Date(Date.UTC(1900, 0, 1));
		d.setUTCDate(d.getUTCDate() + date - 1);
		dout = [d.getUTCFullYear(), d.getUTCMonth()+1,d.getUTCDate()];
		dow = d.getUTCDay();
		if(date < 60) dow = (dow + 6) % 7;
		if(b2) dow = fix_hijri(d, dout);
	}
	out.y = dout[0]; out.m = dout[1]; out.d = dout[2];
	out.S = time % 60; time = Math.floor(time / 60);
	out.M = time % 60; time = Math.floor(time / 60);
	out.H = time;
	out.q = dow;
	return out;
}
SSF.parse_date_code = parse_date_code;
function datenum_local(v/*:Date*/, date1904/*:?boolean*/)/*:number*/ {
	if(!(v instanceof Date) || isNaN(v.getTime())) return NaN;
	var out = date_to_serial(v.getFullYear(), v.getMonth()+1, v.getDate(), v.getHours(), v.getMinutes(), v.getSeconds(), v.getMilliseconds());
	if(date1904) out -= 1462;
	return out;
}
