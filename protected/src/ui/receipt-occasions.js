      // =====================================================================
      // Ten receipt formats shared by the occasions (bill, prescription, due date card, lucky ticket, award,
      // forecast, nutrition facts, report card, delivery label, wish list). A design picks the format with
      // receiptStyle and the occasion with an art key (occ-birthday, occ-xmas, occ-newyear, occ-valentine).
      // The words here are made up for fun. Works on thermal rolls: B&W, no thin grey.
      // =====================================================================
      var RO_DATA = {
        party: null,
        birthday: {
          tag: 'HAPPY BIRTHDAY', orn: 'balloons', shop: 'THE BIRTHDAY SHOP', thanks: 'THANK YOU FOR CELEBRATING',
          bill: [['Birthday wishes', '99+'], ['Candles blown', '1 WISH'], ['Cake slices', 'ALL'], ['Hugs received', 'FREE'], ['Age', 'A NUMBER']], total: ['TOTAL HAPPINESS', 'PRICELESS'],
          rx: { patient: 'The birthday star', meds: ['Cake, two slices', 'Laughter, every hour', 'Hugs, as needed', 'One long nap after'], note: 'May cause extreme joy.', doc: 'Dr. Party, M.D. (Make a Difference)' },
          library: { title: 'THE STORY OF ANOTHER YEAR', rows: ['First greeting', 'The birthday song', 'Candles and a wish', 'The best hug'] },
          lotto: { title: 'LUCKY BIRTHDAY DRAW', prize: 'PRIZE: A GREAT YEAR' },
          award: { title: 'CERTIFICATE OF AWESOMENESS', why: 'For another trip around the sun, done with style', by: 'The Committee of Cake' },
          forecast: { title: 'BIRTHDAY FORECAST', now: '100% CHANCE OF CAKE', rows: [['MORNING', 'Warm greetings'], ['NOON', 'Heavy feasting'], ['EVENING', 'Gift showers'], ['NIGHT', 'Wild dancing']] },
          facts: { title: 'Birthday Facts', per: 'Per 1 amazing person', rows: [['Joy', '200%'], ['Cake', '150%'], ['Friends', '100%'], ['Wrinkles', '0%'], ['Regrets', '0%']] },
          report: { title: 'PARTY REPORT CARD', rows: [['Smiling', 'A+'], ['Dancing', 'A'], ['Cake eating', 'A+'], ['Going to bed', 'F']], remark: 'Excellent. Please repeat next year.' },
          parcel: { from: 'Everyone who loves you', what: '1 box of good wishes', stamp: 'HANDLE WITH CAKE' },
          list: { title: 'BIRTHDAY WISH LIST', items: ['A big cake', 'Good friends', 'More photos', 'Extra sleep', 'A great year'], done: 3 }
        },
        xmas: {
          tag: 'MERRY CHRISTMAS', orn: 'holly', shop: "SANTA'S WORKSHOP", thanks: 'HAVE A VERY MERRY ONE',
          bill: [['Christmas cheer', '1 SLEIGH'], ['Carols sung', '12'], ['Gifts wrapped', 'MANY'], ['Hot cocoa', 'REFILLED'], ['Family time', 'FREE']], total: ['TOTAL JOY', 'OVERFLOWING'],
          rx: { patient: 'The whole family', meds: ['Cocoa, one warm mug', 'Carols, repeat twice', 'Hugs under mistletoe', 'Second dessert'], note: 'Contagious cheer is expected.', doc: 'Dr. S. Claus, North Pole' },
          library: { title: 'A CHRISTMAS STORY', rows: ['Tree lights on', 'First carol', 'Gifts opened', 'Noche buena'] },
          lotto: { title: 'CHRISTMAS RAFFLE', prize: 'PRIZE: A WARM HEART' },
          award: { title: 'OFFICIAL NICE LIST', why: 'For being kind, merry and mostly on time', by: 'Office of Santa Claus' },
          forecast: { title: 'HOLIDAY FORECAST', now: 'HEAVY CHEER, SOME SNOW', rows: [['MORNING', 'Sleepy smiles'], ['NOON', 'Food coma'], ['EVENING', 'Carol winds'], ['MIDNIGHT', 'Gift storm']] },
          facts: { title: 'Christmas Facts', per: 'Per 1 merry guest', rows: [['Cheer', '300%'], ['Ham', '180%'], ['Love', '100%'], ['Sleep', '12%'], ['Diet', '0%']] },
          report: { title: 'NICE LIST REPORT', rows: [['Sharing', 'A+'], ['Kindness', 'A'], ['Wrapping', 'B-'], ['Waiting', 'C']], remark: 'Santa is pleased. Carry on.' },
          parcel: { from: 'The North Pole', what: '1 sack of merry memories', stamp: 'DO NOT OPEN TILL 25' },
          list: { title: 'DEAR SANTA LIST', items: ['Time with family', 'Good food', 'Warm hugs', 'A white Christmas', 'Peace and quiet'], done: 3 }
        },
        newyear: {
          tag: 'HAPPY NEW YEAR', orn: 'fireworks', shop: 'MIDNIGHT MART', thanks: 'SEE YOU NEXT YEAR',
          bill: [['New beginnings', '365'], ['Fireworks', 'PLENTY'], ['Toasts made', '10'], ['Resolutions', '3 (maybe)'], ['Old worries', 'RETURNED']], total: ['TOTAL HOPE', 'UNLIMITED'],
          rx: { patient: 'Everyone at midnight', meds: ['Fresh start, one dose', 'Toast, at midnight', 'Sleep, when possible', 'Water, lots of it'], note: 'Effects last twelve months.', doc: 'Dr. N. Year, Countdown Clinic' },
          library: { title: 'CHAPTER ONE OF THE YEAR', rows: ['The countdown', 'First firework', 'First hug', 'First photo'] },
          lotto: { title: 'LUCKY NEW YEAR DRAW', prize: 'PRIZE: 365 GOOD DAYS' },
          award: { title: 'SURVIVOR OF THE YEAR', why: 'For making it through and still looking great', by: 'The Midnight Council' },
          forecast: { title: '12 MONTH FORECAST', now: 'BRIGHT WITH NEW CHANCES', rows: [['JAN-MAR', 'Fresh starts'], ['APR-JUN', 'Sunny plans'], ['JUL-SEP', 'Good luck'], ['OCT-DEC', 'Big wins']] },
          facts: { title: 'New Year Facts', per: 'Per 1 hopeful heart', rows: [['Hope', '365%'], ['Luck', '150%'], ['Noise', '200%'], ['Sleep', '5%'], ['Looking back', '1%']] },
          report: { title: 'LAST YEAR REPORT', rows: [['Trying hard', 'A+'], ['Having fun', 'A'], ['Saving', 'B'], ['Sleeping early', 'D']], remark: 'Promoted to the next year.' },
          parcel: { from: 'The year that was', what: '12 months of new chances', stamp: 'OPEN AT MIDNIGHT' },
          list: { title: 'MY RESOLUTIONS', items: ['Laugh more', 'Call home often', 'Try something new', 'Drink more water', 'Take more photos'], done: 1 }
        },
        valentine: {
          tag: "HAPPY VALENTINE'S", orn: 'hearts', shop: 'THE LOVE SHOP', thanks: 'COME BACK WITH YOUR HEART',
          bill: [['Butterflies', '100'], ['Sweet words', 'ENDLESS'], ['Holding hands', 'ALL DAY'], ['Roses', '12'], ['Tampo', 'VOIDED']], total: ['TOTAL LOVE', 'FOREVER'],
          rx: { patient: 'Two hearts', meds: ['Hugs, three a day', 'One good dinner', 'Compliments, often', 'Hold hands until better'], note: 'No known cure. Do not stop.', doc: 'Dr. Cupid, Heart Clinic' },
          library: { title: 'OUR LOVE STORY', rows: ['First hello', 'First date', 'First photo together', 'Today'] },
          lotto: { title: 'LOVE LOTTERY', prize: 'JACKPOT: YOU AND ME' },
          award: { title: 'BEST VALENTINE', why: 'For stealing a heart and never giving it back', by: "Cupid's Head Office" },
          forecast: { title: 'LOVE FORECAST', now: 'SWEET WITH A CHANCE OF KILIG', rows: [['MORNING', 'Sweet texts'], ['NOON', 'Shared fries'], ['EVENING', 'Rose showers'], ['NIGHT', 'Cuddle front']] },
          facts: { title: 'Love Facts', per: 'Per 1 couple', rows: [['Kilig', '250%'], ['Trust', '100%'], ['Patience', '95%'], ['Sharing food', '50%'], ['Doubt', '0%']] },
          report: { title: 'PARTNER REPORT CARD', rows: [['Listening', 'A'], ['Sweetness', 'A+'], ['Replying fast', 'B+'], ['Choosing food', 'C']], remark: 'A keeper. Do not return.' },
          parcel: { from: 'Your favourite person', what: '1 heart, slightly smitten', stamp: 'FRAGILE: MY HEART' },
          list: { title: 'DATE NIGHT LIST', items: ['Take a photo', 'Share dessert', 'Dance once', 'Say I love you', 'Plan the next one'], done: 2 }
        }
      };
      var RO_FORMATS = ['occbill', 'occrx', 'occlibrary', 'occlotto', 'occaward', 'occforecast', 'occfacts', 'occreport', 'occparcel', 'occlist'];
      function roOccasion() {
        for (var i = 0; i < themeArt.length; i++) {
          var m = /^occ-(birthday|xmas|newyear|valentine)$/.exec(themeArt[i]);
          if (m) return RO_DATA[m[1]];
        }
        return RO_DATA.birthday;
      }

      function composeOccasionReceipt(style, E) {
        var W = E.W, n = E.n, D = roOccasion(), ink = E.ink, mono = E.mono, sans = E.sans, display = E.display, serif = E.serif;
        var M = 30, inner = W - 2 * M, cx = W / 2;
        // The renter can change any of these words (ui/design-words.js). Texts are looked up here, while the blocks are listed, so the
        // paper is cut to fit the new words. tag stands for the small line inside a longer text; raw = already looked up, or the renter's own.
        var tag = E.kick ? '{line}' : D.tag;
        var blocks = [];
        // Every block knows its height, so the paper is cut to the right length before drawing.
        var add = function (h, draw) { blocks.push({ h: h, draw: draw || function () { }, keys: rtPending }); rtPending = []; };        // keys: the texts looked up for this block
        var gap = function (h) { add(h); };
        var text = function (str, font, size, opts) {
          var o = opts || {};
          if (!o.raw) str = rtText(str);
          if (!str) return;
          add(Math.round(size * 1.38), function (ctx, H, y) { H.drawRaw(str, font, size, o.align || 'center', o.x === undefined ? cx : o.x, y + size, o.color); });
        };
        var fitted = function (str, font, start, min, raw) {
          if (!raw) str = rtText(str);
          if (!str) return;
          var maxW = 0, f = E.fitText(str, font, maxW || inner, start, min, true);
          f.lines.forEach(function (ln) { text(ln, font, f.fs, { raw: true }); });
        };
        var wrapped = function (str, font, size, maxW) {
          var words = rtText(str).split(' '), line = '', per = Math.max(10, Math.floor((maxW || inner) / (size * 0.6)));
          words.forEach(function (wd) { if (line && (line + ' ' + wd).length > per) { text(line, font, size, { raw: true }); line = wd; } else line = line ? line + ' ' + wd : wd; });
          if (line) text(line, font, size, { raw: true });
        };
        var dash = function () { add(28, function (ctx, H, y) { H.drawDash(M, inner, y + 18); }); };
        var rule = function (lw, x1, x2) { add(lw + 12, function (ctx, H, y) { H.drawRule(x1 === undefined ? M : x1, x2 === undefined ? W - M : x2, y + 6 + lw / 2, lw); }); };
        var kickLine = function (size) { text(E.kick || rtText(D.tag), '700 {S}px ' + mono, size, { raw: true }); };
        var row = function (left, right, size, font, rightRaw) {
          left = rtText(left); if (!rightRaw) right = rtText(right);
          if (!left && !right) return;
          add(Math.round(size * 1.5), function (ctx, H, y) {
            var fl = font || '700 {S}px ' + mono;
            H.drawRaw(left, fl, size, 'left', M, y + size, null, right ? inner * 0.6 : inner);
            H.drawRaw(right, fl, size, 'right', W - M, y + size, null, left ? inner * 0.38 : inner);
          });
        };
        var bar = function (str, size) {
          str = rtText(str);
          add(size + 26, function (ctx, H, y) {
            ctx.fillStyle = ink; ctx.fillRect(M, y + 4, inner, size + 16);
            H.drawRaw(str, '400 {S}px ' + display, size, 'center', cx, y + size + 7, '#ffffff');
          });
        };
        var orn = function () {
          add(64, function (ctx, H, y) {
            [-120, 0, 120].forEach(function (dx, i) { npOrn(ctx, D.orn, cx + dx, y + 32, i === 1 ? 28 : 20, ink); });
          });
        };
        var photos = function (opts) {
          var o = opts || {}, pad = o.pad || 0, pw = inner - 2 * pad;
          var ph = n === 1 ? E.soloPh(pw, Math.round(pw * 1.04)) : n === 2 ? Math.round(pw * 0.76) : n === 3 ? Math.round(pw * 0.64) : Math.round(pw * 0.52);
          var g = o.gap === undefined ? 14 : o.gap;
          add(n * ph + (n - 1) * g, function (ctx, H, y) {
            for (var i = 0; i < n; i++) H.drawPhoto(E.shots[i], M + pad, y + i * (ph + g), pw, ph, o.photo || { border: 3 });
          });
        };
        var barcode = function (seed, label) {
          add(62, function (ctx, H, y) { H.drawBarcode((W - 320) / 2, y + 6, 320, 50, seed); });
          if (label) text(label, '700 {S}px ' + mono, 15);
        };
        var checkRow = function (label, done) {
          label = rtText(label);
          if (!label) return;
          add(40, function (ctx, H, y) {
            ctx.strokeStyle = ink; ctx.lineWidth = 3; ctx.strokeRect(M + 8, y + 7, 24, 24);
            if (done) { ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(M + 12, y + 19); ctx.lineTo(M + 19, y + 27); ctx.lineTo(M + 36, y + 4); ctx.stroke(); }
            H.drawRaw(label, '700 {S}px ' + mono, 22, 'left', M + 50, y + 27);
          });
        };
        var sign = function (who) {
          gap(34);
          rule(2, cx - 140, cx + 140);
          text(who, '700 {S}px ' + mono, 15);
        };
        var note = function () { if (E.rNoteU) { gap(6); text(E.rNoteU, '700 {S}px ' + mono, 16, { raw: true }); } };

        gap(30);
        if (style === 'occbill') {
          orn();
          fitted(D.shop, '400 {S}px ' + display, 54, 30);
          kickLine(18);
          text(E.dateTxt + '  ' + E.timeTxt + '  ·  ORDER ' + E.order, '700 {S}px ' + mono, 15);
          dash(); photos(); gap(14);
          fitted(E.name, '700 {S}px ' + sans, 36, 20, true);
          dash();
          row('ITEM', 'QTY', 18);
          D.bill.forEach(function (r) { row(r[0], r[1], 20); });
          dash();
          row(D.total[0], D.total[1], 25);
          dash();
          text(D.thanks, '700 {S}px ' + mono, 17);
          note(); barcode(11, E.order);
        } else if (style === 'occrx') {
          var rx = [rtText('Rx'), rtText('PRESCRIPTION'), E.kick || rtText(D.tag)];
          add(86, function (ctx, H, y) {
            H.drawRaw(rx[0], '700 {S}px ' + serif, 76, 'left', M, y + 66, null, 150);
            H.drawRaw(rx[1], '400 {S}px ' + display, 40, 'right', W - M, y + 34, null, inner - 170);
            H.drawRaw(rx[2], '700 {S}px ' + mono, 16, 'right', W - M, y + 64, null, inner - 170);
          });
          rule(5);
          row('PATIENT', D.rx.patient.toUpperCase(), 17);
          row('DATE', E.dateTxt, 17);
          rule(2);
          gap(6); photos(); gap(14);
          fitted(E.name, '700 {S}px ' + sans, 34, 20, true);
          gap(6);
          D.rx.meds.forEach(function (m, i) { row((i + 1) + '. ' + m, '', 20); });
          gap(8);
          wrapped('NOTE: ' + D.rx.note.toUpperCase(), '700 {S}px ' + mono, 17);
          sign(D.rx.doc);
          note(); gap(10); barcode(23);
          orn();
        } else if (style === 'occlibrary') {
          bar('DUE DATE CARD', 40);
          text(D.library.title, '700 {S}px ' + mono, 18);
          text(tag + '  ·  ' + E.order, '700 {S}px ' + mono, 15);
          gap(8); photos(); gap(14);
          fitted(E.name, '700 {S}px ' + serif, 40, 22, true);
          gap(8); rule(3);
          row('MOMENT', 'DATE STAMPED', 17);
          rule(2);
          D.library.rows.forEach(function (r) { row(r, E.dateTxt, 19); rule(1); });
          gap(8);
          text('RETURN THIS MEMORY: NEVER', '700 {S}px ' + mono, 18);
          orn(); note(); barcode(37, E.order);
        } else if (style === 'occlotto') {
          add(8, function (ctx) { ctx.fillStyle = ink; ctx.fillRect(M, 30, inner, 6); });
          fitted(D.lotto.title, '400 {S}px ' + display, 56, 28);
          kickLine(18);
          add(78, function (ctx, H, y) {
            var seed = (sessionNumber || 1) * 7919 + 13, step = inner / 6;
            for (var i = 0; i < 6; i++) {
              seed = (seed * 48271) % 2147483647;
              var bx = M + step * (i + 0.5);
              ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(bx, y + 40, 30, 0, Math.PI * 2); ctx.fill();
              H.drawRaw(String(1 + seed % 49).padStart(2, '0'), '700 {S}px ' + mono, 26, 'center', bx, y + 49, '#ffffff');
            }
          });
          dash(); photos({ pad: 8, photo: { border: 3, radius: 18 } }); gap(16);
          fitted(E.name, '700 {S}px ' + sans, 36, 20, true);
          dash();
          fitted(D.lotto.prize, '400 {S}px ' + display, 40, 24);
          text('DRAW DATE ' + E.dateTxt + '  ·  ' + E.timeTxt, '700 {S}px ' + mono, 15);
          text('KEEP THIS TICKET. YOU ALREADY WON.', '700 {S}px ' + mono, 16);
          orn(); note(); barcode(41, E.order);
        } else if (style === 'occaward') {
          orn();
          fitted(D.award.title, '700 {S}px ' + serif, 40, 24);
          gap(6); text('IS PROUDLY GIVEN TO', '700 {S}px ' + mono, 16);
          fitted(E.name, '400 {S}px ' + display, 58, 26, true);
          gap(10); photos({ pad: 14, photo: { border: 4, doubleInset: 8 } }); gap(16);
          wrapped(D.award.why.toUpperCase(), '700 {S}px ' + mono, 19);
          gap(4); kickLine(16);
          add(116, function (ctx, H, y) {
            ctx.strokeStyle = ink; ctx.lineWidth = 4;
            ctx.beginPath(); ctx.arc(cx, y + 62, 46, 0, Math.PI * 2); ctx.stroke();
            ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, y + 62, 37, 0, Math.PI * 2); ctx.stroke();
            npStar(ctx, cx, y + 63, 26, 5, 0.45, ink);
          });
          sign(D.award.by);
          text(E.dateTxt + '  ·  ' + E.order, '700 {S}px ' + mono, 15);
          note();
        } else if (style === 'occforecast') {
          bar(D.forecast.title, 38);
          text(E.dateTxt + '  ·  ' + tag, '700 {S}px ' + mono, 16);
          var now = rtText(D.forecast.now);
          add(96, function (ctx, H, y) {
            npOrn(ctx, D.orn, M + 44, y + 48, 40, ink);
            var f = E.fitText(now, '400 {S}px ' + display, inner - 100, 40, 20, true);
            f.lines.forEach(function (ln, i) { H.drawRaw(ln, '400 {S}px ' + display, f.fs, 'left', M + 100, y + (f.lines.length > 1 ? 42 + i * 36 : 62)); });
          });
          dash(); photos(); gap(14);
          fitted(E.name, '700 {S}px ' + sans, 34, 20, true);
          rule(3);
          D.forecast.rows.forEach(function (r) { row(r[0], r[1], 21); rule(1); });
          gap(6);
          text('STAY TUNED AND KEEP SMILING', '700 {S}px ' + mono, 16);
          note(); barcode(53, E.order);
        } else if (style === 'occfacts') {
          rule(3);
          var facts = rtText(D.facts.title);
          add(72, function (ctx, H, y) {
            var f = E.fitText(facts, '800 {S}px ' + sans, inner, 56, 30, false);
            H.drawRaw(facts, '800 {S}px ' + sans, f.fs, 'left', M, y + 54);
          });
          row(D.facts.per, E.dateTxt, 17, '700 {S}px ' + sans);
          rule(14);
          gap(6); photos({ gap: 10 }); gap(12);
          fitted(E.name, '800 {S}px ' + sans, 34, 20, true);
          rule(8);
          row('Amount per celebration', '% Daily', 17, '800 {S}px ' + sans);
          rule(3);
          D.facts.rows.forEach(function (r) { row(r[0], r[1], 26, '800 {S}px ' + sans); rule(2); });
          rule(10);
          wrapped(tag + '. Values are based on one very happy day.', '600 {S}px ' + sans, 17);
          orn(); note(); barcode(67, E.order);
        } else if (style === 'occreport') {
          kickLine(18);
          fitted(D.report.title, '400 {S}px ' + display, 52, 28);
          rule(4);
          row('STUDENT', E.name.length > 24 ? E.name.slice(0, 23) + '…' : E.name, 18, null, true);
          row('TERM', E.dateTxt, 18);
          rule(2); gap(6); photos(); gap(14);
          rule(3); row('SUBJECT', 'GRADE', 18); rule(2);
          D.report.rows.forEach(function (r) { row(r[0].toUpperCase(), r[1], 25); rule(1); });
          gap(10);
          wrapped('REMARKS: ' + D.report.remark.toUpperCase(), '700 {S}px ' + mono, 18);
          sign('CLASS ADVISER OF FUN');
          orn(); note(); barcode(71, E.order);
        } else if (style === 'occparcel') {
          var parcel = [rtText('PRIORITY DELIVERY'), E.kick || rtText(D.tag)];
          add(92, function (ctx, H, y) {
            ctx.strokeStyle = ink; ctx.lineWidth = 4; ctx.strokeRect(M, y + 4, inner, 80);
            H.drawRaw(parcel[0], '400 {S}px ' + display, 42, 'left', M + 16, y + 46, null, inner - 110);
            H.drawRaw(parcel[1], '700 {S}px ' + mono, 16, 'left', M + 16, y + 72, null, inner - 110);
            npOrn(ctx, D.orn, W - M - 48, y + 44, 30, ink);
          });
          gap(6);
          row('FROM', D.parcel.from, 17);
          fitted('TO: {name}', '800 {S}px ' + sans, 38, 20);
          row('CONTENTS', D.parcel.what, 17);
          rule(5); gap(6); photos(); gap(14);
          var stamp = rtText(D.parcel.stamp);
          add(76, function (ctx, H, y) {
            ctx.strokeStyle = ink; ctx.lineWidth = 6; ctx.strokeRect(M + 20, y + 6, inner - 40, 60);
            var f = E.fitText(stamp, '400 {S}px ' + display, inner - 70, 40, 22, false);
            H.drawRaw(stamp, '400 {S}px ' + display, f.fs, 'center', cx, y + 36 + f.fs * 0.35, null, inner - 70);
          });
          row('SHIPPED ' + E.dateTxt, E.order, 17);
          note(); barcode(83, 'TRACKING ' + E.order + '-{datenum}');
        } else { // occlist
          orn();
          fitted(D.list.title, '400 {S}px ' + display, 52, 28);
          text(tag + '  ·  ' + E.dateTxt, '700 {S}px ' + mono, 16);
          dash(); photos({ pad: 10, photo: { border: 3, offsetShadow: 8 } }); gap(20);
          fitted(E.name, '700 {S}px ' + serif, 40, 22, true);
          dash();
          D.list.items.forEach(function (it, i) { checkRow(it, i < D.list.done); });
          dash();
          text(D.thanks, '700 {S}px ' + mono, 17);
          note(); barcode(97, E.order);
        }
        gap(34);

        var H = blocks.reduce(function (a, b) { return a + b.h; }, 0);
        var ctx = E.initCanvas(Math.round(H)), helpers = E.makeHelpers(ctx), y = 0;
        blocks.forEach(function (b) { rtPending = b.keys; b.draw(ctx, helpers, y); rtMark('', (y + b.h / 2) / H); y += b.h; });
        return E.finishCanvas(ctx);
      }
      Object.keys(RO_DATA).forEach(function (k) { if (RO_DATA[k] && ART_KEYS.indexOf('occ-' + k) < 0) ART_KEYS.push('occ-' + k); });
