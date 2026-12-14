import {
  newCode, displayCode, normCode, DAY, MIN, LIFETIME_EXP, MAX_DEVICES, BONUS_SUBFOLDER, PAPER_SIZES,
  putLicense, sendMail, codeEmail, EMAIL_RE, normExtras, logEmailChange
} from './core.mjs';

export const ALL_PLANS = {
  // Monthly Subscriptions (30 days from first unlock)
  online: {
    id: 'online',
    title: 'Monthly Online',
    category: 'monthly',
    price: 799,
    priceStr: '₱799 / month',
    description: 'iPad, tablet or laptop browser · online · unlimited events',
    days: 30,
    lifetime: false,
    devices: 1,
    traditional: true,
    offlineOpt: false,
    offlineOnly: false
  },
  offline: {
    id: 'offline',
    title: 'Monthly Offline (Laptop + Android)',
    category: 'monthly',
    price: 999,
    priceStr: '₱999 / month',
    description: 'Windows / Mac + Android tablet offline apps · zero internet needed',
    days: 30,
    lifetime: false,
    devices: 1,
    traditional: true,
    offlineOpt: true,
    offlineOnly: true
  },
  both: {
    id: 'both',
    title: 'Monthly Online + Offline',
    category: 'monthly',
    price: 1399,
    priceStr: '₱1,399 / month',
    description: 'Both: online booth & offline desktop app',
    days: 30,
    lifetime: false,
    devices: 1,
    traditional: true,
    offlineOpt: true,
    offlineOnly: false
  },

  // Per Event Packages (24 hours on event date)
  laptop: {
    id: 'laptop',
    title: 'Event Pass (Per Event)',
    category: 'event',
    price: 599,
    priceStr: '₱599 / event',
    description: 'Tablet or laptop · guest screen, auto-print · online or offline app',
    days: 1,
    lifetime: false,
    devices: 1,
    traditional: true,
    offlineOpt: true,
    offlineOnly: false
  },

  // Lifetime Packages (Never expires, 5 devices)
  lifeonline: {
    id: 'lifeonline',
    title: 'Lifetime Online',
    category: 'lifetime',
    price: 3299,
    priceStr: '₱3,299 one-time',
    description: 'Tablet or laptop in the browser · every event · never expires · 5 devices',
    days: 1,
    lifetime: true,
    devices: 5,
    traditional: true,
    offlineOpt: false,
    offlineOnly: false
  },
  lifeoffline: {
    id: 'lifeoffline',
    title: 'Lifetime Offline',
    category: 'lifetime',
    price: 3999,
    priceStr: '₱3,999 one-time',
    description: 'The Windows / Mac / Android app, works with no internet · every event · never expires · 5 devices (excluding 360 booth)',
    days: 1,
    lifetime: true,
    devices: 5,
    traditional: true,
    offlineOpt: true,
    offlineOnly: true,
    spin360: false
  },
  lifetime: {
    id: 'lifetime',
    title: 'Lifetime Online + Offline',
    category: 'lifetime',
    price: 4999,
    priceStr: '₱4,999 one-time',
    description: 'Both: online booth & offline Windows / Mac / Android app · never expires · 5 devices (excluding 360 booth)',
    days: 1,
    lifetime: true,
    devices: 5,
    traditional: true,
    offlineOpt: true,
    offlineOnly: false,
    spin360: false
  },

  // Add-ons for existing Lifetime owners
  addon_spin360: {
    id: 'addon_spin360',
    title: 'Add 360 Video Desk',
    category: 'addon',
    price: 1500,
    priceStr: '₱1,500 one-time',
    description: 'Optional add-on: unlocks 360 video recording, studio, slow-mo, music & QR sharing',
    spin360: true
  },
  addon_offline: {
    id: 'addon_offline',
    title: 'Add Offline App Later',
    category: 'addon',
    price: 2200,
    priceStr: '₱2,200 one-time',
    description: 'For Lifetime Online owners: unlocks Windows / Mac / Android app',
    traditional: true,
    offlineOpt: true,
    offlineOnly: false
  },
  addon_online: {
    id: 'addon_online',
    title: 'Add Online Booth Later',
    category: 'addon',
    price: 1500,
    priceStr: '₱1,500 one-time',
    description: 'For Lifetime Offline owners: unlocks online booth & My Events',
    traditional: true,
    offlineOpt: true,
    offlineOnly: false
  }
};

export function getPlanDeliverables(planKey, code) {
  const p = ALL_PLANS[planKey] || ALL_PLANS.online;
  const isOffline = !!p.offlineOpt;
  const isOnline = !p.offlineOnly;

  const files = [];
  const links = [];

  if (isOnline) {
    files.push({
      id: 'setup-guide',
      name: 'Laptop Setup Guide (PDF)',
      url: '/lifetime/photobooth4u-setup-guide.pdf',
      badge: 'PDF Guide',
      desc: 'Laptop booth: camera, lighting, gallery, printing & sharing setup'
    });
    files.push({
      id: 'tablet-guide',
      name: 'Tablet Guide (PDF)',
      url: '/lifetime/photobooth4u-tablet-guide.pdf',
      badge: 'PDF Guide',
      desc: 'Quick iPad and Android tablet setup instructions'
    });
    links.push({
      id: 'launch-booth',
      name: 'Launch Online Booth',
      url: code ? `/?code=${encodeURIComponent(code)}` : '/',
      desc: 'Open the booth in your browser with your access code pre-filled'
    });
  }

  links.push({
    id: 'my-events',
    name: 'My Account & Events Portal',
    url: code ? `/myaccount/${encodeURIComponent(code)}` : '/myaccount/',
    desc: 'Manage or remove devices, view event galleries, guest payments and print settings'
  });

  if (isOffline) {
    files.push({
      id: 'offline-guide',
      name: 'Offline App Guide (PDF)',
      url: '/lifetime/photobooth4u-offline-app-guide.pdf',
      badge: 'PDF Guide',
      desc: 'Windows / Mac / Android app: install, activation, DSLR over USB & offline Wi-Fi guest sharing'
    });
    links.push({
      id: 'app-downloads',
      name: 'Offline App Downloads',
      url: code ? `/app/#${encodeURIComponent(code)}` : '/app/',
      desc: 'Download desktop app for Windows 10/11 (.exe), Mac Apple Silicon (.dmg) or Mac Intel (.dmg)'
    });
    links.push({
      id: 'android-app',
      name: 'Android Tablet App',
      url: '/downloads/',
      desc: 'Download the Android APK, then enter your access code on the tablet'
    });
  }

  // Printing guides are for every plan: online plans print through the Print Helper or AirPrint.
  files.push({
    id: 'hiti-guide',
    name: 'Hiti / Photo Printer Guide (PDF)',
    url: '/lifetime/photobooth4u-hiti-printing-guide.pdf',
    badge: 'PDF Guide',
    desc: 'Fast auto-printing setup for Hiti, DNP and Canon Selphy photo printers'
  });
  links.push({
    id: 'dnp-guide',
    name: 'DNP Photo Printer Guide',
    url: '/how-to-print-dnp/',
    desc: 'Step-by-step setup for DNP RX1HS, DS620, DS40 with 2×6 strip auto-cut'
  });
  links.push({
    id: 'extras-guide',
    name: 'Booth Extras Guide',
    url: '/how-to-extras/',
    desc: 'Vintage looks, photographer desk, print preview and the printed flipbook'
  });
  if (p.spin360 === true) {
    links.push({
      id: 'spin-guide',
      name: '360 Video Guide',
      url: '/how-to-360/',
      desc: 'Record, send, edit and share 360 videos: camera settings, the 360 desk and its looks'
    });
  }
  links.push({
    id: 'printers-list',
    name: 'Which Printers Work',
    url: '/printers/',
    desc: 'DNP, HiTi, Citizen, Mitsubishi, Sinfonia, Selphy, Epson and thermal printers'
  });
  links.push({
    id: 'mitsubishi-guide',
    name: 'Mitsubishi Printer Guide',
    url: '/how-to-print-mitsubishi/',
    desc: 'Mitsubishi CP-D70DW to CP-D90DW, CP-K60DW-S, CP-M1E on Windows and Mac'
  });
  links.push({
    id: 'sinfonia-guide',
    name: 'Sinfonia Printer Guide',
    url: '/how-to-print-sinfonia/',
    desc: 'Sinfonia Color Stream CS2, S2145, S3 on Windows and Mac'
  });
  links.push({
    id: 'citizen-guide',
    name: 'Citizen Printer Guide',
    url: '/how-to-print-citizen/',
    desc: 'Citizen CX-02, CX-02W, CY-02 and CZ-01 photo printers on Windows and Mac'
  });
  links.push({
    id: 'thermal-guide',
    name: 'Thermal Printer Guide',
    url: '/how-to-print-thermal/',
    desc: '80 / 58 mm receipt printers: Bluetooth on Android, USB on Windows and Mac'
  });

  return { files, links };
}

async function freshKey(store) {
  let key;
  do { key = newCode(); } while (await store.get(key));
  return key;
}

export async function fulfillPlanPayment({ store, planKey, name, email, renewCode, now, origin, updateLabel = false, updateEmail = false }) {
  now = now || Date.now();
  const planCfg = ALL_PLANS[planKey] || ALL_PLANS.online;
  let code = null;
  let renewed = false;
  let mainRec = null;

  // Renew / Upgrade existing code if provided
  if (renewCode) {
    const key = normCode(renewCode);
    const existing = key ? await store.get(key, { type: 'json' }) : null;
    if (existing && existing.kind !== 'bonus') {
      if (planCfg.category === 'addon') {
        if (planCfg.id === 'addon_offline') {
          existing.offlineOpt = true;
          existing.offlineOnly = false;
        } else if (planCfg.id === 'addon_online') {
          existing.offlineOnly = false;
        } else if (planCfg.id === 'addon_spin360') {
          existing.extras = normExtras(existing.extras);
          existing.extras.spin360 = true;
        }
      } else if (planCfg.category === 'lifetime') {
        existing.lifetime = true;
        existing.maxDevices = Math.max(existing.maxDevices || 1, planCfg.devices || 5);
        if (existing.status === 'active') existing.expiresAt = LIFETIME_EXP;
        if (planCfg.offlineOpt) existing.offlineOpt = true;
        if (planCfg.offlineOnly) existing.offlineOnly = true;
        if (!planCfg.offlineOnly) existing.offlineOnly = false;
        if (planCfg.spin360 === false && (!existing.extras || existing.extras.spin360 === undefined)) {
          existing.extras = normExtras(existing.extras);
          existing.extras.spin360 = false;
        }
        existing.upgrade = { plan: 'lifetime', at: now };
      } else if (planCfg.category === 'monthly' || planCfg.category === 'event') {
        const addDays = planCfg.days || (planCfg.category === 'monthly' ? 30 : 1);
        if (existing.status === 'active') {
          const expired = !existing.expiresAt || existing.expiresAt <= now;
          existing.expiresAt = Math.max(existing.expiresAt || 0, now) + addDays * DAY;
          existing.days = expired ? addDays : (existing.days || 0) + addDays;
        } else if (existing.status === 'unused') {
          if (existing.startsAt && existing.startsAt + (existing.days || 0) * DAY <= now) existing.startsAt = null;
          existing.days = (existing.days || 0) + addDays;
        }
        if (planCfg.category === 'monthly') existing.upgrade = { plan: 'monthly', days: addDays, at: now };
        if (planCfg.offlineOpt) existing.offlineOpt = true;
        if (planCfg.offlineOnly) existing.offlineOnly = true;
        if (!planCfg.offlineOnly) existing.offlineOnly = false;
      }
      // Optionally update account name / email on renewal (preserving Drive folderName so photos never move)
      const cleanName = String(name || '').replace(/[<>]/g, '').trim().slice(0, 80);
      if (updateLabel && cleanName) {
        if (!existing.folderName) existing.folderName = existing.label || existing.code;
        existing.label = cleanName;
      } else if (planCfg.category !== 'addon' && existing.label) {
        for (const p of Object.values(ALL_PLANS)) {
          if (p.category === 'addon') continue;
          if (existing.label.endsWith(' · ' + p.title)) {
            if (!existing.folderName) existing.folderName = existing.label;
            existing.label = existing.label.slice(0, -p.title.length) + planCfg.title;
            break;
          }
          if (existing.label === p.title + ' · ' + existing.code) {
            if (!existing.folderName) existing.folderName = existing.label;
            existing.label = planCfg.title + ' · ' + existing.code;
            break;
          }
        }
      }
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (cleanEmail && EMAIL_RE.test(cleanEmail) && (updateEmail || !existing.email)) {
        logEmailChange(existing, cleanEmail, now, updateEmail ? 'admin' : 'payment');
        existing.email = cleanEmail;
      }
      if (!existing.print) {
        existing.print = { enabled: true, sizes: [...PAPER_SIZES], eventLimit: 0, sessionLimit: 0 };
      }
      // Always ensure the booth feature switches are on after any renewal/upgrade
      existing.retakeOpt = true;
      existing.payOpt = true;
      existing.lockOpt = true;
      existing.gifOpt = true;
      try {
        await putLicense(store, existing.key, existing);
      } catch {
        await store.setJSON(existing.key, existing);
      }
      code = existing.code;
      mainRec = existing;
      renewed = true;
    }
  }

  // Provision new code
  if (!code) {
    const key = await freshKey(store);
    const cleanLabel = (name || '').trim().slice(0, 80);
    const label = cleanLabel ? `${cleanLabel} · ${planCfg.title}` : `${planCfg.title} · ${displayCode(key)}`;
    const folderName = cleanLabel ? `${cleanLabel} · ${displayCode(key)}` : displayCode(key);

    mainRec = {
      key,
      code: displayCode(key),
      kind: 'rental',
      label,
      folderName,
      days: planCfg.days || 1,
      lifetime: !!planCfg.lifetime,
      maxDevices: planCfg.devices || 1,
      defaultTheme: null,
      startsAt: null, // Begins counting upon first redemption on device
      print: { enabled: true, sizes: [...PAPER_SIZES], eventLimit: 0, sessionLimit: 0 },
      traditional: planCfg.traditional !== false,
      orientation: planCfg.orientation || 'either',
      gifOpt: true,
      offlineOpt: !!planCfg.offlineOpt,
      offlineOnly: !!planCfg.offlineOnly,
      extras: normExtras(planCfg.spin360 === true ? { spin360: true } : { spin360: false }),
      // Automatically enable all booth feature switches for every paid plan:
      retakeOpt: true,   // Give retake switch
      payOpt: true,      // Guest payment (vouchers; the GCash / Maya QR part needs the internet)
      lockOpt: true,     // Lock booth with PIN
      arrangePrintOpt: false, // Off by default unless Admin enables it
      status: 'unused',
      createdAt: now,
      redeemedAt: null,
      expiresAt: null,
      deviceId: null,
      email: email || null
    };

    try {
      await putLicense(store, key, mainRec);
    } catch {
      await store.setJSON(key, mainRec);
    }
    code = mainRec.code;
    renewed = false;

    // Send confirmation email if email relay is active
    if (email && origin) {
      try {
        const mail = codeEmail([mainRec], origin);
        await sendMail({ to: email, ...mail });
      } catch (err) {
        console.warn('Payment email notice error (non-fatal):', err.message);
      }
    }
  }

  const deliverables = getPlanDeliverables(planCfg.id, code);

  return {
    code,
    rec: mainRec,
    plan: planCfg,
    renewed,
    files: deliverables.files,
    links: deliverables.links
  };
}
