      // Camera-family USB setup notes for the camera section. The phone's Roving page controls the booth computer;
      // cameras connect to that computer over USB rather than directly to the phone.
      (function initCameraModelGuides() {
        const root = document.getElementById('cameraModelGuides');
        const info = document.getElementById('cameraGuideInfo');
        if (!root || !info) return;

        const guides = {
          a6300: {
            title: 'Sony A6300',
            connection: [
              'On the camera, open MENU → Setup → USB Connection → PC Remote.',
              'Connect the camera to the booth computer with a USB data cable (Micro-USB on the A6300), then turn the camera on.',
              'Close Sony Imaging Edge, Remote Camera Control, and any other app using the camera before connecting.'
            ],
            settings: [
              'Use still-photo mode and Single Shooting. Set image quality to JPEG or RAW+JPEG; avoid RAW-only.',
              'For this booth, use PC Only as the remote save destination when the camera offers it. Keep an SD card inserted if PC Only is unavailable.',
              'For flash, start at 1/160 s or slower; adjust aperture and ISO for your light and group depth.',
              'Keep the camera menu closed during live view. Use a charged battery or AC/dummy-battery power and disable Auto Power OFF for long events.'
            ]
          },
          a7iii: {
            title: 'Sony A7 III',
            connection: [
              'Before plugging in, open MENU → Network → Ctrl w/ Smartphone → Ctrl w/ Smartphone → Off.',
              'Then open MENU → Setup → USB Connection → PC Remote.',
              'Close Sony Imaging Edge and any other app using the camera.',
              'Connect the camera directly to the booth computer with a USB data cable, then turn the camera on. Use its USB-C or its Micro-USB port, not both. If it was already plugged in, unplug it and plug it in again.',
              'Pick the camera in the Camera list above and wait about 5 seconds for the live picture. Then take a test photo in the Focus & Test tab.'
            ],
            settings: [
              'Use still-photo mode and Single Shooting. Set image quality to JPEG or RAW+JPEG; avoid RAW-only.',
              'Keep an SD card with free space in slot 1 if you want a backup copy on the camera.',
              'For flash, start at 1/160 s or slower; adjust aperture and ISO for your light and group depth.',
              'Keep the camera menu closed during live view. Use a charged battery or AC/dummy-battery power and disable Auto Power OFF for long events.'
            ]
          },
          a7iv: {
            title: 'Sony A7 IV',
            connection: [
              'On the camera, open MENU → Setup → USB → USB Connection Mode → Remote Shooting.',
              'If USB Connection Mode is Sel. When Connect, connect the USB-C data cable and choose Remote Shooting on the camera prompt.',
              'Close Sony Imaging Edge and any other app using the camera. Do not keep the camera connected to a smartphone while using computer remote control.'
            ],
            settings: [
              'Use still-photo mode and Single Shooting. Set image quality to JPEG or RAW+JPEG; avoid RAW-only.',
              'Set MENU → Network → ImageCnct./Remote Sht. → Remote Shoot Setting → Still Img. Save Dest. to Destination Only (PC Only). Keep a card in slot 1 if Destination Only is unavailable.',
              'For flash, start at 1/160 s or slower; adjust aperture and ISO for your light and group depth.',
              'Keep the camera menu closed during live view. Use a charged battery or reliable external power and disable Auto Power OFF for long events.'
            ]
          },
          canon: {
            title: 'Canon EOS DSLR / M / R',
            connection: [
              'Connect the camera directly to the booth computer with a data USB cable (no hub). Use a charged battery or AC/dummy-battery power; the laptop may not power the camera.',
              'On EOS R models with Choose USB connection app, select Photo Import/Remote Control. Menu names and availability vary by body.',
              'Turn Wi-Fi/NFC off if enabled. Close EOS Utility and photo-import apps, then power-cycle and reconnect the camera.'
            ],
            settings: [
              'Use still-photo mode (P, Tv, Av, or M), not Movie mode. Use Single frame drive and leave the lens on AF unless you pre-focus manually.',
              'Use JPEG or RAW+JPEG, not RAW-only. Keep a formatted, unlocked, fast SD card with free space; JPEG-only can shorten saving time when photos go to the card.',
              'For manual flash/strobe in Live View, disable Silent LV shooting and Exposure simulation if available; for a Canon Speedlite, make sure Flash firing is enabled. Start at 1/160 s or slower in M mode.',
              'Keep the camera menu closed during live view. Disable Auto Power OFF for long events; use external power if the camera will stay on for hours.'
            ]
          },
          nikon: {
            title: 'Nikon DSLR / Z series',
            connection: [
              'Connect the camera directly to the booth computer with a data USB cable (no hub). Use the camera’s USB data port and turn it on.',
              'If the camera offers USB or USB data connection mode, choose MTP/PTP (older bodies may call this PTP). Do not choose USB streaming, iPhone, or USB-LAN for booth capture.',
              'Turn Wi-Fi off and close NX Tether, Nikon Transfer, or another app that may already be using the camera.'
            ],
            settings: [
              'Use still-photo mode (M, P, A, or S), Single frame drive, and AF on the lens for normal autofocus. For manual focus, focus once on the guest spot.',
              'The booth normally requests JPEG Fine and a suitable still-photo size. To keep RAW backups, enable camera-card backup in the booth and use RAW+JPEG; avoid RAW-only.',
              'For flash, start at 1/160 s or slower and set aperture/ISO for the room and group depth.',
              'Keep the camera menu closed during live view. Use a charged battery or external power and disable Auto Power OFF for long events.'
            ]
          },
          lumix: {
            title: 'Panasonic Lumix S5 II / S5 / S1 / GH / G9',
            connection: [
              'On the camera, open the Setup menu → IN/OUT → USB → USB Mode → PC(Tether). Older bodies list it under Setup → USB Mode.',
              'Connect the camera directly to the booth laptop with a USB-C data cable (no hub), then turn the camera on. The booth laptop app drives it; tablets need an HDMI capture card for now.',
              'Turn Wi-Fi and Bluetooth off and close LUMIX Tether or any other app using the camera.'
            ],
            settings: [
              'Use a photo mode (P, A, S or M), not movie mode, and single shooting.',
              'The booth sets JPEG Fine and sends photos straight to the laptop, so no memory card is needed. To keep RAW backups on the card, turn on camera-card backup in the booth and use RAW+FINE.',
              'Use AF-C with face/eye detection, or MF focused once on the guest spot: the Lumix will not take a photo it cannot focus.',
              'For flash, start at 1/160 s or slower. Keep the camera menu closed during live view, use a charged battery or DC coupler, and turn off auto power off for long events.'
            ]
          }
        };

        function addList(title, items) {
          const heading = document.createElement('p');
          heading.className = 'panel-label';
          heading.style.margin = '10px 0 4px';
          heading.textContent = title;
          info.appendChild(heading);
          const list = document.createElement('ul');
          list.style.margin = '0';
          list.style.paddingLeft = '20px';
          items.forEach(function (text) {
            const item = document.createElement('li');
            item.style.marginTop = '4px';
            item.textContent = text;
            list.appendChild(item);
          });
          info.appendChild(list);
        }

        root.querySelectorAll('[data-camera-guide]').forEach(function (button) {
          button.addEventListener('click', function () {
            const guide = guides[button.getAttribute('data-camera-guide')];
            if (!guide) return;
            root.querySelectorAll('[data-camera-guide]').forEach(function (other) {
              const selected = other === button;
              other.classList.toggle('active', selected);
              other.setAttribute('aria-pressed', selected ? 'true' : 'false');
            });
            info.replaceChildren();
            const title = document.createElement('p');
            title.className = 'panel-label';
            title.style.margin = '0';
            title.textContent = guide.title + ' · setup for Roving Photoman';
            info.appendChild(title);
            addList('Connect', guide.connection);
            addList('Recommended settings', guide.settings);
            info.hidden = false;
          });
        });
      })();
