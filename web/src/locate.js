// The person's own position, only when they ask for it.
const WHY = {
  1: "Location is turned off for this site. Allow it in your browser settings, or search for an address.",
  2: "Your device couldn't work out where it is. Try again outside, or search for an address.",
  3: "Finding your location took too long. Try again, or search for an address.",
};
const options = { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 };
const read = ({ coords: c }) => ({ lon: c.longitude, lat: c.latitude, within: c.accuracy * (3937 / 1200) });
const fault = (e) => Object.assign(new Error(WHY[e.code] ?? WHY[2]), { code: e.code });

export const whereAmI = () => new Promise((resolve, reject) => {
  if (!navigator.geolocation) return reject(new Error("This browser can't share your location. Search for an address instead."));
  navigator.geolocation.getCurrentPosition((p) => resolve(read(p)), (e) => reject(fault(e)), options);
});

/** Keep reporting the position. Returns a function that stops. */
export function follow(onMove, onFail) {
  if (!navigator.geolocation) { onFail(new Error("This browser can't share your location.")); return () => {}; }
  const id = navigator.geolocation.watchPosition((p) => onMove(read(p)), (e) => onFail(fault(e)), options);
  return () => navigator.geolocation.clearWatch(id);
}
