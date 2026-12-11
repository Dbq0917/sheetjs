'use strict';

const TWO_DIGITS = /^\d$/;

function pad2(value) {
  return TWO_DIGITS.test(String(value)) ? `0${value}` : String(value);
}

class ExcelCalendarDate {
  constructor(parts) {
    this.kind = "excel-calendar-date";
    this.serial = parts.serial;
    this.year = parts.year;
    this.month = parts.month;
    this.day = parts.day;
    this.hour = parts.hour || 0;
    this.minute = parts.minute || 0;
    this.second = parts.second || 0;
    this.millisecond = parts.millisecond || 0;
    this.fakeLeapDay = Boolean(parts.fakeLeapDay);
    this.date1904 = Boolean(parts.date1904);
  }

  get dateOnly() {
    return `${this.year}-${pad2(this.month)}-${pad2(this.day)}`;
  }

  get timeOnly() {
    return `${pad2(this.hour)}:${pad2(this.minute)}:${pad2(this.second)}`;
  }

  get iso() {
    const fraction = this.millisecond ? `.${String(this.millisecond).padStart(3, "0")}` : "";
    return `${this.dateOnly}T${this.timeOnly}${fraction}`;
  }

  format(pattern = "yyyy-mm-dd hh:mm:ss") {
    return pattern
      .replace(/yyyy/g, String(this.year))
      .replace(/mm/g, pad2(this.month))
      .replace(/dd/g, pad2(this.day))
      .replace(/hh/g, pad2(this.hour))
      .replace(/MM/g, pad2(this.minute))
      .replace(/ss/g, pad2(this.second));
  }

  toNativeDate() {
    if (this.fakeLeapDay) return null;
    return new Date(this.year, this.month - 1, this.day, this.hour, this.minute, this.second, this.millisecond);
  }

  valueOf() {
    return this.serial;
  }

  toString() {
    return `${this.dateOnly} ${this.timeOnly}`;
  }

  toJSON() {
    return this.iso;
  }
}

function componentsFromUtcDay(dayOffsetFrom1900Jan1) {
  const date = new Date(Date.UTC(1900, 0, 1));
  date.setUTCDate(date.getUTCDate() + dayOffsetFrom1900Jan1);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function excelSerialToCalendar(input, options = {}) {
  const serial = typeof input === "number" ? input : Number(input);
  if (!Number.isFinite(serial)) return null;

  const adjustedSerial = options.date1904 ? serial + 1462 : serial;
  const wholeDays = Math.trunc(adjustedSerial);
  const fractionalDay = adjustedSerial - wholeDays;
  let timeMilliseconds = Math.round(fractionalDay * 86400000);
  if (timeMilliseconds >= 86400000) {
    wholeDays += 1;
    timeMilliseconds -= 86400000;
  }
  if (timeMilliseconds < 0) timeMilliseconds = 0;

  const hour = Math.floor(timeMilliseconds / 3600000);
  const minute = Math.floor((timeMilliseconds % 3600000) / 60000);
  const second = Math.floor((timeMilliseconds % 60000) / 1000);
  const millisecond = timeMilliseconds % 1000;

  let calendar;
  let fakeLeapDay = false;

  if (wholeDays === 60) {
    calendar = { year: 1900, month: 2, day: 29 };
    fakeLeapDay = true;
  } else if (wholeDays === 0) {
    calendar = { year: 1899, month: 12, day: 30 };
  } else if (wholeDays < 60) {
    calendar = componentsFromUtcDay(wholeDays - 1);
  } else {
    calendar = componentsFromUtcDay(wholeDays - 2);
  }

  return new ExcelCalendarDate({
    serial,
    ...calendar,
    hour,
    minute,
    second,
    millisecond,
    fakeLeapDay,
    date1904: Boolean(options.date1904),
  });
}

function calendarText(value) {
  if (value instanceof ExcelCalendarDate) return value.toString();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  return value === null || value === undefined ? "" : String(value);
}

module.exports = {
  ExcelCalendarDate,
  excelSerialToCalendar,
  calendarText,
  pad2,
};
