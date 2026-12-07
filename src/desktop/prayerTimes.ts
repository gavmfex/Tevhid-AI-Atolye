// Prayer times for the Home page's bar, worked out on this computer from the sun's position: no account,
// no network. Diyanet's angles and safety minutes; checked against its İstanbul table (6 Nov 2026), within a minute.

export type City = { name: string; lat: number; lon: number }
export const CITIES: City[] = ([
  ['Adana', 37, 35.32], ['Adıyaman', 37.76, 38.28], ['Afyonkarahisar', 38.76, 30.54], ['Ağrı', 39.72, 43.05], ['Aksaray', 38.37, 34.03], ['Amasya', 40.65, 35.83], ['Ankara', 39.93, 32.86], ['Antalya', 36.89, 30.71], ['Ardahan', 41.11, 42.7],
  ['Artvin', 41.18, 41.82], ['Aydın', 37.84, 27.84], ['Balıkesir', 39.65, 27.88], ['Bartın', 41.63, 32.34], ['Batman', 37.88, 41.13], ['Bayburt', 40.26, 40.22], ['Bilecik', 40.14, 29.98], ['Bingöl', 38.88, 40.5], ['Bitlis', 38.4, 42.11],
  ['Bolu', 40.74, 31.61], ['Burdur', 37.72, 30.29], ['Bursa', 40.19, 29.06], ['Çanakkale', 40.15, 26.41], ['Çankırı', 40.6, 33.62], ['Çorum', 40.55, 34.95], ['Denizli', 37.78, 29.09], ['Diyarbakır', 37.91, 40.24], ['Düzce', 40.84, 31.16],
  ['Edirne', 41.68, 26.56], ['Elazığ', 38.67, 39.22], ['Erzincan', 39.75, 39.49], ['Erzurum', 39.9, 41.27], ['Eskişehir', 39.78, 30.52], ['Gaziantep', 37.07, 37.38], ['Giresun', 40.91, 38.39], ['Gümüşhane', 40.46, 39.48], ['Hakkâri', 37.58, 43.74],
  ['Hatay', 36.2, 36.16], ['Iğdır', 39.92, 44.04], ['Isparta', 37.76, 30.55], ['İstanbul', 41.01, 28.98], ['İzmir', 38.42, 27.14], ['Kahramanmaraş', 37.58, 36.93], ['Karabük', 41.2, 32.62], ['Karaman', 37.18, 33.23], ['Kars', 40.6, 43.1],
  ['Kastamonu', 41.38, 33.78], ['Kayseri', 38.72, 35.49], ['Kilis', 36.72, 37.12], ['Kırıkkale', 39.85, 33.52], ['Kırklareli', 41.74, 27.23], ['Kırşehir', 39.15, 34.17], ['Kocaeli', 40.77, 29.92], ['Konya', 37.87, 32.48], ['Kütahya', 39.42, 29.98],
  ['Malatya', 38.35, 38.31], ['Manisa', 38.61, 27.43], ['Mardin', 37.31, 40.74], ['Mersin', 36.8, 34.63], ['Muğla', 37.22, 28.36], ['Muş', 38.73, 41.49], ['Nevşehir', 38.62, 34.71], ['Niğde', 37.97, 34.68], ['Ordu', 40.98, 37.88],
  ['Osmaniye', 37.07, 36.25], ['Rize', 41.03, 40.52], ['Sakarya', 40.78, 30.4], ['Samsun', 41.29, 36.33], ['Siirt', 37.93, 41.94], ['Sinop', 42.03, 35.15], ['Sivas', 39.75, 37.02], ['Şanlıurfa', 37.16, 38.79], ['Şırnak', 37.52, 42.46],
  ['Tekirdağ', 40.98, 27.51], ['Tokat', 40.31, 36.55], ['Trabzon', 41, 39.72], ['Tunceli', 39.11, 39.55], ['Uşak', 38.68, 29.41], ['Van', 38.49, 43.38], ['Yalova', 40.65, 29.27], ['Yozgat', 39.82, 34.81], ['Zonguldak', 41.45, 31.79],
] as [string, number, number][]).map(([name, lat, lon]) => ({ name, lat, lon }))

const TURKEY_OFFSET = 3
const rad = (deg: number) => deg * Math.PI / 180
const deg = (value: number) => value * 180 / Math.PI
const sin = (d: number) => Math.sin(rad(d)), cos = (d: number) => Math.cos(rad(d))

export type PrayerName = 'imsak' | 'gunes' | 'ogle' | 'ikindi' | 'aksam' | 'yatsi'
/** Minutes from midnight (Turkey time) of each time on the given day (year, month 1-12, day). */
export function prayerTimes(city: City, year: number, month: number, day: number): Record<PrayerName, number> {
  const d = Date.UTC(year, month - 1, day, 12) / 86400000 - 10957.5 // days from 2000-01-01 12:00 UTC
  const g = 357.529 + .98560028 * d, q = 280.459 + .98564736 * d
  const longitude = q + 1.915 * sin(g) + .02 * sin(2 * g)
  const tilt = 23.439 - .00000036 * d
  const declination = deg(Math.asin(sin(tilt) * sin(longitude)))
  const rightAscension = deg(Math.atan2(cos(tilt) * sin(longitude), cos(longitude))) / 15
  const equation = ((q / 15 - rightAscension + 12) % 24 + 24) % 24 - 12
  const noon = 12 + TURKEY_OFFSET - city.lon / 15 - equation
  const hours = (altitude: number) => deg(Math.acos((sin(altitude) - sin(city.lat) * sin(declination)) / (cos(city.lat) * cos(declination)))) / 15
  const shadow = deg(Math.atan(1 / (1 + Math.tan(rad(Math.abs(city.lat - declination))))))
  const minutes = (value: number, safety = 0) => Math.round(value * 60 + safety)
  return {
    imsak: minutes(noon - hours(-18)), gunes: minutes(noon - hours(-.833), -7), ogle: minutes(noon, 5),
    ikindi: minutes(noon + hours(shadow), 4), aksam: minutes(noon + hours(-.833), 7), yatsi: minutes(noon + hours(-17)),
  }
}

/** The next time to pray from `now`, and how many minutes are left; sunrise is not a prayer, so it is skipped. */
export function nextPrayer(city: City, now: Date): { name: PrayerName; friday: boolean; minutes: number } {
  const local = new Date(now.getTime() + TURKEY_OFFSET * 3600000)
  const [year, month, day] = [local.getUTCFullYear(), local.getUTCMonth() + 1, local.getUTCDate()]
  const clock = local.getUTCHours() * 60 + local.getUTCMinutes()
  const today = prayerTimes(city, year, month, day)
  for (const name of ['imsak', 'ogle', 'ikindi', 'aksam', 'yatsi'] as const) {
    if (today[name] > clock) return { name, friday: name === 'ogle' && local.getUTCDay() === 5, minutes: today[name] - clock }
  }
  const tomorrow = new Date(Date.UTC(year, month - 1, day + 1))
  const first = prayerTimes(city, tomorrow.getUTCFullYear(), tomorrow.getUTCMonth() + 1, tomorrow.getUTCDate())
  return { name: 'imsak', friday: false, minutes: first.imsak + 1440 - clock }
}
