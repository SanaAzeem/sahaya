function getPosition(highAccuracy, timeoutMs, maxAgeMs) {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: highAccuracy,
      timeout: timeoutMs,
      maximumAge: maxAgeMs === undefined ? 60000 : maxAgeMs
    });
  });
}

// ---------- live location every 30 seconds ----------
let trackingTimer = null;
let trackingStopTimer = null;
let trackingId = null;

function stopSahayaTracking() {
  if (trackingTimer) clearInterval(trackingTimer);
  if (trackingStopTimer) clearTimeout(trackingStopTimer);
  trackingTimer = null;
  trackingStopTimer = null;
  if (trackingId !== null) {
    const id = trackingId;
    trackingId = null;
    fetch('/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: id })
    }).catch(function () {});
  }
}
window.stopSahayaTracking = stopSahayaTracking;

function startSahayaTracking(eventId) {
  if (trackingTimer) clearInterval(trackingTimer);
  if (trackingStopTimer) clearTimeout(trackingStopTimer);
  trackingId = eventId;

  trackingTimer = setInterval(async function () {
    try {
      let pos;
      try {
        pos = await getPosition(true, 10000, 0);
      } catch (e1) {
        pos = await getPosition(false, 10000, 0);
      }
      await fetch('/location', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: eventId,
          lat: pos.coords.latitude,
          lon: pos.coords.longitude
        })
      });
    } catch (e) {
      // no location this time, try again in 30 seconds
    }
  }, 30000);

  // safety: stop by itself after 30 minutes
  trackingStopTimer = setTimeout(stopSahayaTracking, 30 * 60 * 1000);
}

// ---------- the alert ----------
window.sendSahayaAlert = async function (reason) {
  let lat = null, lon = null, note = '';
  if (!navigator.geolocation) {
    note = ' [location not supported]';
  } else {
    let pos = null, err = null;
    try {
      pos = await getPosition(true, 8000);      // GPS or best guess
    } catch (e1) {
      err = e1;
      try {
        pos = await getPosition(false, 8000);   // easier network guess
        err = null;
      } catch (e2) {
        err = e2;
      }
    }
    if (pos) {
      lat = pos.coords.latitude;
      lon = pos.coords.longitude;
      note = ' [location accuracy about ' + Math.round(pos.coords.accuracy) + ' m]';
    } else {
      const why = err && err.code === 1 ? 'permission denied'
                : err && err.code === 3 ? 'timed out'
                : 'position unavailable';
      note = ' [location not available: ' + why + ']';
    }
  }
  try {
    const r = await fetch('/alert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: reason + note, lat: lat, lon: lon })
    });
    const event = await r.json();
    if (event && event.id && navigator.geolocation) {
      startSahayaTracking(event.id);
    }
    return event;
  } catch (e) {
    return { telegram: 'server not reachable' };
  }
};

// Ask for location permission early, when START is pressed,
// so the alert is not delayed by a permission box in an emergency.
document.getElementById('orb').addEventListener('click', function () {
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(function () {}, function () {}, { timeout: 10000 });
  }
});