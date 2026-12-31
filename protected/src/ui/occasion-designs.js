      // ---- Newspaper ready designs: one per page in ui/newspaper.js ----
      (function () {
        var cat = { birthday: 'Birthday', xmas: 'Christmas', newyear: 'New Year', valentine: 'Valentines', wedding: 'Wedding' };
        var other = { 'np-debut-dispatch': 'Debut', 'np-baby-bulletin': 'Baby Shower', 'np-blessing-courier': 'Christening', 'np-campus-dispatch': 'Graduation', 'np-company-ledger': 'Corporate', 'np-little-explorer': 'Kids Party', 'np-anniversary-herald': 'Anniversary' };
        var names = { black: "'Playfair Display', serif", serif: "'Playfair Display', serif", heavy: "'Abril Fatface', cursive", cond: "'Bebas Neue', cursive", caps: "'Cinzel', serif", sans: "'Montserrat', sans-serif", script: "'Great Vibes', cursive", fun: "'Pacifico', cursive" };
        var script = { 'np-vow-journal': 1, 'np-sweetheart-journal': 1, 'np-mistletoe-chronicle': 1, 'np-debut-dispatch': 1, 'np-amour-weekly': 1, 'np-ever-after': 1 };
        var title = function (s) { return s === s.toUpperCase() ? s.toLowerCase().replace(/(^|\s)([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); }) : s; };
        Object.keys(NP_STYLES).forEach(function (id) {
          var s = NP_STYLES[id], wide = s.lay === 'newsw2', own = other[id] || cat[s.o];
          THEMES.push({
            id: id, name: title(s.n) + (wide ? ' · 6×4' : ''), cats: own ? ['Newspaper', own] : ['Newspaper'],
            tags: 'newspaper front page headline news ' + (own || '').toLowerCase() + ' ' + (s.tone === 'color' ? 'colour color' : s.tone === 'sepia' ? 'sepia vintage' : 'black and white') + (wide ? ' landscape 6x4' : ' a4'),
            sample: s.nm, layout: s.lay, preset: 'none', color: s.paper, elements: 'none', frame: 'auto', text: s.ink,
            font: script[id] ? "'Great Vibes', cursive" : names[s.mf], dateFont: "'Playfair Display', serif",
            titleBg: false, outline: false, shadow: false, titleStyle: 'classic', art: [id]
          });
        });
      })();

      // ---- Receipt ready designs: the ten occasion formats for each of the four occasions ----
      (function () {
        var shots = { 1: ['receipt1', 'receipt1c'], 2: ['receipt2', 'receipt2c'], 3: ['receipt', 'receiptc'], 4: ['receipt4', 'receipt4c'] };
        // format, photos, colour
        var kinds = [['occbill', 3, 0, 'Order Bill'], ['occrx', 1, 1, 'Prescription'], ['occlibrary', 2, 0, 'Due Date Card'], ['occlotto', 1, 1, 'Lucky Ticket'], ['occaward', 1, 0, 'Award'],
          ['occforecast', 2, 1, 'Forecast'], ['occfacts', 2, 0, 'Nutrition Facts'], ['occreport', 3, 1, 'Report Card'], ['occparcel', 1, 0, 'Delivery Label'], ['occlist', 4, 1, 'Wish List']];
        var occ = [
          ['birthday', 'Birthday', 'Birthday', ['#fff3f6', '#3d0f22'], 'Mia turns 7'],
          ['xmas', 'Christmas', 'Christmas', ['#f2faf3', '#10301c'], 'The Reyes Family'],
          ['newyear', 'New Year', 'New Year', ['#fff9ea', '#1b1a38'], 'Cheers to Us'],
          ['valentine', 'Valentine', 'Valentines', ['#fff0f1', '#4a0d1d'], 'Ana & Miguel']
        ];
        occ.forEach(function (o) {
          kinds.forEach(function (k) {
            var colour = !!k[2];
            THEMES.push({
              id: 'rc-' + o[0] + '-' + k[0].slice(3), name: o[1] + ' ' + k[3] + (colour ? ' · Colour' : ''), cats: ['Receipt', o[2]],
              tags: 'receipt ' + (colour ? 'colour color' : 'thermal black and white') + ' ' + o[2].toLowerCase() + ' ' + k[3].toLowerCase(),
              sample: o[4], layout: shots[k[1]][k[2]], receiptStyle: k[0], preset: 'none', color: colour ? o[3][0] : '#ffffff', elements: 'none', frame: 'auto',
              text: colour ? o[3][1] : '#000000', font: "'Inter', sans-serif", dateFont: "'Courier New', monospace", titleBg: false, outline: false, shadow: false, art: ['occ-' + o[0]]
            });
          });
        });
      })();

      // ---- Colour ready designs: ten for each of the four occasions ----
      (function () {
        var F = {
          script: "'Great Vibes', cursive", brush: "'Satisfy', cursive", dance: "'Dancing Script', cursive", pacifico: "'Pacifico', cursive", cookie: "'Cookie', cursive", lobster: "'Lobster', cursive", paris: "'Parisienne', cursive", allura: "'Allura', cursive",
          fun: "'Fredoka', sans-serif", round: "'Quicksand', sans-serif", soft: "'Comfortaa', sans-serif", pop: "'Poppins', sans-serif", clean: "'Montserrat', sans-serif", tall: "'Bebas Neue', cursive",
          play: "'Playfair Display', serif", abril: "'Abril Fatface', cursive", cinzel: "'Cinzel', serif", garamond: "'Cormorant Garamond', serif", fraunces: "'Fraunces', serif", hand: "'Caveat', cursive", thin: "'Amatic SC', cursive"
        };
        var add = function (occ, cat, sample, id, name, o) {
          var t = {
            id: id, name: name, cats: [cat], tags: occ + ' ' + (o.tags || ''), sample: o.sample || sample, layout: o.layout, preset: o.preset || 'none', color: o.color,
            elements: o.elements || 'none', frame: o.frame || '#ffffff', text: o.text, font: F[o.font], dateFont: F[o.date || 'clean'], titleBg: !!o.bg, outline: false, shadow: false
          };
          if (o.bg) t.titleBgColor = o.bg;
          if (o.style) t.titleStyle = o.style;
          if (o.kicker) t.kicker = o.kicker;
          if (o.upper) t.upper = true;
          if (o.art) t.art = o.art;
          if (o.pal) t.artPal = o.pal;
          THEMES.push(t);
        };

        var b = function (id, name, o) { add('birthday party', 'Birthday', 'Mia', 'bd-' + id, name, o); };
        b('bunting', 'Party Bunting Strip', { layout: 'strip', color: '#fff6e9', frame: '#ffffff', text: '#c2417a', font: 'pacifico', date: 'round', style: 'turns', kicker: 'Happy Birthday', elements: 'confetti', art: ['bunting'], pal: { a: '#ef5d8f', b: '#ffbe3d', c: '#3fb8af' }, tags: 'bunting flags colourful' });
        b('candles', 'Candle Wishes', { layout: 'strip4', color: '#2b2d5c', frame: '#ffffff', text: '#ffe08a', font: 'fun', date: 'round', style: 'wedding', kicker: 'Make a wish', art: ['candles'], pal: { a: '#ff6b8a', b: '#ffd166', c: '#58c7f3' }, tags: 'candles navy cake' });
        b('cupcake', 'Cupcake Social', { layout: 'grid4', color: '#ffe3ec', frame: '#ffffff', text: '#9b1d52', font: 'lobster', date: 'round', style: 'turns', kicker: 'Sweet celebration', art: ['cupcakes'], pal: { a: '#ff8fb3', b: '#c98a5e', c: '#ffffff' }, tags: 'cupcake pink sweet' });
        b('balloons', 'Balloon Sky', { layout: 'hero', color: '#cfeaff', frame: '#ffffff', text: '#1f4e8c', font: 'fun', date: 'soft', style: 'turns', kicker: 'Party time', elements: 'clouds', art: ['balloonpair'], pal: { a: '#ff5d6c', b: '#ffc93c', c: '#6a5cff' }, tags: 'balloons blue sky kids' });
        b('presents', 'Gift Table', { layout: 'trio', color: '#fdf3d7', frame: '#ffffff', text: '#7a3b12', font: 'abril', date: 'clean', style: 'wedding', kicker: 'Unwrap the fun', art: ['presents'], pal: { a: '#e4572e', b: '#ffcf56', c: '#2a9d8f' }, tags: 'presents gifts cream' });
        b('hats', 'Party Hats Pop', { layout: 'duo', color: '#6d4aff', frame: '#ffffff', text: '#ffffff', font: 'fun', date: 'round', style: 'blocks', kicker: 'Let us party', elements: 'confetti', art: ['partyhats'], pal: { a: '#ffd23f', b: '#ff5d8f', c: '#46e0c2', blocks: ['#ff5d8f', '#ffb000', '#21b7a6', '#3d7bff'] }, tags: 'purple party hats blocks' });
        b('neon', 'Neon Night Party', { layout: 'land2', preset: 'neon', color: '#120a24', frame: '#ff4fd8', text: '#7df9ff', font: 'tall', date: 'clean', style: 'wedding', kicker: 'BIRTHDAY BASH', upper: true, art: ['fireworks'], pal: { a: '#ff4fd8', b: '#7df9ff', c: '#ffe66d' }, sample: 'Jay', tags: 'neon night landscape' });
        b('golden', 'Golden Eighteen', { layout: 'strip', preset: 'blackgold', color: '#141210', frame: '#d4af37', text: '#f2dc9b', font: 'script', date: 'cinzel', style: 'bignum', kicker: '18', elements: 'glitter', sample: 'Sofia', tags: 'debut eighteen black gold milestone' });
        b('garden', 'Garden Tea Birthday', { layout: 'feature', color: '#e9f1df', frame: '#ffffff', text: '#3f5b32', font: 'dance', date: 'garamond', style: 'wedding', kicker: 'Celebrating', elements: 'florals', art: ['daisy'], sample: 'Lola Nena', tags: 'garden sage daisy elegant senior' });
        b('retro', 'Retro Sundae', { layout: 'land3', color: '#f7c59f', frame: '#fff8ee', text: '#8a2b1d', font: 'lobster', date: 'soft', style: 'turns', kicker: 'Happy Birthday', art: ['cherries'], sample: 'Carlo', tags: 'retro peach cherries landscape' });

        var x = function (id, name, o) { add('christmas holiday', 'Christmas', 'The Reyes Family', 'xm-' + id, name, o); };
        x('lights', 'Porch Lights', { layout: 'strip', color: '#0f2a22', frame: '#f8f2e4', text: '#fbe7ab', font: 'cookie', date: 'cinzel', style: 'turns', kicker: 'Merry and Bright', elements: 'snowflakes', art: ['stringlights'], pal: { a: '#ffd35c', b: '#ff6b6b', c: '#6ee7a8', line: '#c9d6cf' }, tags: 'string lights green night' });
        x('snowman', 'Snowman Friends', { layout: 'grid4', color: '#bfe0f2', frame: '#ffffff', text: '#14425f', font: 'fun', date: 'round', style: 'turns', kicker: 'Let it snow', elements: 'snowflakes', art: ['snowman'], tags: 'snowman blue winter kids' });
        x('santa', 'Santa Is Here', { layout: 'hero', color: '#a81f28', frame: '#fff7ec', text: '#fff3d6', font: 'pacifico', date: 'round', style: 'wedding', kicker: 'Ho ho ho', elements: 'snowflakes', art: ['santahat'], tags: 'santa red hat' });
        x('gifts', 'Under the Tree', { layout: 'strip4', color: '#f6efe0', frame: '#ffffff', text: '#8c1c24', font: 'play', date: 'garamond', style: 'wedding', kicker: 'Merry Christmas', art: ['presents'], pal: { a: '#b3202b', b: '#e2b84f', c: '#1f6b45' }, tags: 'presents cream gifts' });
        x('reunion', 'Christmas Reunion', { layout: 'trio', color: '#16432f', frame: '#f4e3b2', text: '#f4e3b2', font: 'cinzel', date: 'garamond', style: 'wedding', kicker: 'Family Reunion', upper: true, art: ['ornaments'], pal: { ornA: '#c62828', ornB: '#e3bf66' }, tags: 'reunion emerald gold family' });
        x('parol', 'Pasko Lights', { layout: 'duo', preset: 'midnight', color: '#151c46', frame: '#ffd35c', text: '#ffe9a8', font: 'script', date: 'cinzel', style: 'turns', kicker: 'Maligayang Pasko', art: ['stringlights', 'fireworks'], pal: { a: '#ffd35c', b: '#ff7a59', c: '#7ee0ff', line: '#b9c0e8' }, tags: 'pasko parol filipino night' });
        x('kraft', 'Kraft Paper Noel', { layout: 'land2', preset: 'kraft', color: '#c9a578', frame: '#fffaf0', text: '#3d2413', font: 'hand', date: 'soft', style: 'wedding', kicker: 'With love this Christmas', art: ['holly'], tags: 'kraft rustic landscape holly' });
        x('candy', 'Candy Workshop', { layout: 'feature', color: '#ffe4e6', frame: '#ffffff', text: '#b4232f', font: 'lobster', date: 'round', style: 'turns', kicker: 'Sweetest season', elements: 'snowflakes', art: ['cupcakes'], pal: { a: '#e23d4d', b: '#2f8f5b', c: '#ffffff' }, sample: 'The Cruz Kids', tags: 'candy pink sweet kids' });
        x('silent', 'Silent Night', { layout: 'solo', preset: 'midnight', color: '#0d1530', frame: '#e9eefc', text: '#eef3ff', font: 'allura', date: 'garamond', style: 'wedding', kicker: 'Silent night, holy night', elements: 'goldstars', art: ['boughs'], tags: 'silent night navy portrait' });
        x('office', 'Office Christmas Party', { layout: 'land3', color: '#14524a', frame: '#ffffff', text: '#ffffff', font: 'tall', date: 'clean', style: 'wedding', kicker: 'YEAR-END PARTY', upper: true, art: ['presents'], pal: { a: '#e8505b', b: '#ffd166', c: '#8ee3c8' }, sample: 'Team Sunrise', tags: 'corporate office party teal' });

        var ny = function (id, name, o) { add('new year countdown', 'New Year', 'Cheers to Us', 'ny-' + id, name, o); };
        ny('midnight', 'Stroke of Midnight', { layout: 'strip', preset: 'midnight', color: '#10122b', frame: '#d9bd7a', text: '#f4dc95', font: 'cinzel', date: 'clean', style: 'wedding', kicker: 'Happy New Year', upper: true, elements: 'goldstars', art: ['clocks'], pal: { a: '#e5484d', b: '#d9bd7a' }, tags: 'midnight clock navy gold' });
        ny('fireworks', 'Fireworks Show', { layout: 'grid4', color: '#1a1033', frame: '#ffffff', text: '#ffffff', font: 'tall', date: 'clean', style: 'turns', kicker: 'Hello New Year', upper: true, art: ['fireworks'], pal: { a: '#ff5fa2', b: '#ffd84d', c: '#5ee6ff' }, tags: 'fireworks purple bright' });
        ny('confetti', 'Confetti Countdown', { layout: 'strip4', color: '#fff8ea', frame: '#ffffff', text: '#2a2450', font: 'fun', date: 'round', style: 'blocks', kicker: 'Three two one', elements: 'confetti', pal: { blocks: ['#6c4cf1', '#ef4f7a', '#f5a524', '#17a398'] }, sample: 'Cheers', tags: 'confetti white countdown blocks' });
        ny('champagne', 'Champagne Toast', { layout: 'hero', color: '#f3ead6', frame: '#ffffff', text: '#6b4d16', font: 'script', date: 'cinzel', style: 'wedding', kicker: 'A toast to the new year', elements: 'bokeh', art: ['champagne'], tags: 'champagne toast elegant cream' });
        ny('disco', 'Disco Countdown', { layout: 'duo', preset: 'iridescent', color: '#cdb8ff', frame: '#ffffff', text: '#2c1259', font: 'abril', date: 'pop', style: 'turns', kicker: 'Dance into the new year', art: ['discoball'], sample: 'Party Crew', tags: 'disco holographic dance' });
        ny('year', 'Big Year', { layout: 'trio', color: '#111111', frame: '#f4f1e8', text: '#f4f1e8', font: 'abril', date: 'clean', style: 'bignum', kicker: '2027', art: ['fireworks'], pal: { a: '#e8c873', b: '#ffffff', c: '#b08d3f' }, sample: 'New Beginnings', tags: 'year number black 2027' });
        ny('lucky', 'Lucky Red', { layout: 'feature', preset: 'maroon', color: '#8d1420', frame: '#f4d27a', text: '#ffe6a3', font: 'play', date: 'cinzel', style: 'wedding', kicker: 'Good fortune and joy', elements: 'glitter', art: ['fireworks'], pal: { a: '#ffd766', b: '#ffffff', c: '#ffb347' }, sample: 'The Lim Family', tags: 'lucky red gold prosperity' });
        ny('silver', 'Silver Sparkle', { layout: 'land2t', color: '#dfe3ea', frame: '#ffffff', text: '#2e3545', font: 'garamond', date: 'clean', style: 'wedding', kicker: 'Cheers to the new year', elements: 'bokeh', art: ['champagne'], tags: 'silver white landscape' });
        ny('beach', 'First Sunrise', { layout: 'land2', preset: 'sunset', color: '#ff9e6b', frame: '#fff6ea', text: '#4a1838', font: 'pacifico', date: 'soft', style: 'turns', kicker: 'New year, new sunrise', art: ['balloonpair'], pal: { a: '#ff5d73', b: '#ffd166', c: '#7b5cff', line: '#4a1838' }, sample: 'Barkada', tags: 'sunrise beach orange landscape' });
        ny('pop', 'Pop Party New Year', { layout: 'film6', color: '#ffce3a', frame: '#ffffff', text: '#1d1b2f', font: 'fun', date: 'round', style: 'turns', kicker: 'So long, last year', elements: 'confetti', art: ['partyhats'], pal: { a: '#e8437a', b: '#ffffff', c: '#2d6cdf' }, tags: 'six photos yellow party' });

        var v = function (id, name, o) { add('valentines love couple', 'Valentines', 'Ana & Miguel', 'vd-' + id, name, o); };
        v('hearts', 'Sweetheart Strip', { layout: 'strip', color: '#ffd9e0', frame: '#ffffff', text: '#b0123d', font: 'script', date: 'garamond', style: 'wedding', kicker: 'Be my Valentine', elements: 'hearts', art: ['heartpairs'], pal: { a: '#e63963', b: '#ff8fa8', c: '#b0123d', heartA: '#f0587c', heartB: '#ff9db3' }, tags: 'pink hearts classic' });
        v('crimson', 'Crimson Romance', { layout: 'strip4', preset: 'maroon', color: '#7b0f24', frame: '#f6d6d9', text: '#ffe4e8', font: 'allura', date: 'cinzel', style: 'scriptstack', tags: 'red crimson script stacked couple' });
        v('letter', 'Love Letter', { layout: 'trio', color: '#f4e6d2', frame: '#fffaf2', text: '#7c1f2e', font: 'paris', date: 'garamond', style: 'wedding', kicker: 'To my favourite person', art: ['envelopes'], pal: { a: '#b7243d', b: '#e9788c' }, tags: 'love letter envelope vintage' });
        v('roses', 'Rose Garden Date', { layout: 'hero', color: '#fff4f4', frame: '#f3c4cd', text: '#9c2743', font: 'dance', date: 'garamond', style: 'wedding', kicker: 'Date night', art: ['roses'], pal: { rose: '#e0566f', leaf: '#8fae86' }, tags: 'roses garden blush' });
        v('bunting', 'Hearts Bunting', { layout: 'duo', color: '#fff0f3', frame: '#ffffff', text: '#c2185b', font: 'pacifico', date: 'round', style: 'turns', kicker: 'You and me', elements: 'hearts', art: ['bunting'], pal: { a: '#e91e63', b: '#ff8a9e', c: '#c2185b', heartA: '#f48fb1', heartB: '#f8bbd0' }, tags: 'bunting pink cute' });
        v('cherry', 'Cherry Crush', { layout: 'grid4', color: '#c8102e', frame: '#fff1ec', text: '#fff1ec', font: 'lobster', date: 'soft', style: 'turns', kicker: 'Crush on you', art: ['cherries'], sample: 'Bea & Jon', tags: 'cherry red retro' });
        v('ribbon', 'Coquette Bows', { layout: 'feature', preset: 'blush', color: '#fbe3ea', frame: '#ffffff', text: '#a33b5e', font: 'brush', date: 'garamond', style: 'wedding', kicker: 'Forever yours', art: ['coquette'], tags: 'coquette bow ribbon soft pink' });
        v('candle', 'Candlelight Dinner', { layout: 'land2', color: '#22101a', frame: '#e8c3a0', text: '#f7d9bd', font: 'script', date: 'cinzel', style: 'wedding', kicker: 'Our night', elements: 'bokeh', art: ['candles'], pal: { a: '#b23a48', b: '#e8c3a0', c: '#7d2a3c' }, tags: 'candlelight dark landscape' });
        v('sweet', 'Sweet Treats', { layout: 'land3', color: '#ffc2d4', frame: '#ffffff', text: '#7d1040', font: 'fun', date: 'round', style: 'turns', kicker: 'You are so sweet', art: ['cupcakes', 'heartpairs'], pal: { a: '#e8457c', b: '#ffffff', c: '#ffd166' }, sample: 'Love Team', tags: 'sweet cupcake pink landscape' });
        v('galentine', 'Galentines Party', { layout: 'film6', color: '#b794f6', frame: '#ffffff', text: '#ffffff', font: 'fun', date: 'round', style: 'turns', kicker: 'Happy Galentines', elements: 'hearts', art: ['balloonpair'], pal: { a: '#ff5d8f', b: '#ffd6e7', c: '#ff8fab', line: '#ffffff', heartA: '#ffd6e7', heartB: '#ff8fc0' }, sample: 'The Girls', tags: 'galentines friends purple six' });
      })();
      // ---- Tickets & Retro ready designs: drawn by ui/ticket-designs.js ----
      (function () {
        var TR = 'Tickets & Retro';
        var add = function (id, name, cats, layout, tags, o) {
          THEMES.push({
            id: 'tk-' + id, name: name, cats: cats, tags: tags, sample: o.sample, layout: layout, preset: 'none', color: o.color, elements: 'none', frame: o.frame || '#ffffff', text: o.text,
            font: o.font, dateFont: o.dateFont, titleBg: false, outline: false, shadow: false, titleStyle: 'wedding', kicker: o.kicker, art: ['tk-' + id], artPal: o.pal || {}
          });
        };
        var script = "'Great Vibes', cursive", serif = "'Playfair Display', serif", caps = "'Cinzel', serif", sans = "'Montserrat', sans-serif", mono = "'Courier New', monospace", tall = "'Bebas Neue', cursive", brush = "'Satisfy', cursive", abril = "'Abril Fatface', cursive";
        add('movie', 'Movie Night Ticket', [TR, 'Birthday', 'Valentines', 'Anniversary'], 'strip4', 'movie cinema ticket film retro navy cream red love date night',
          { sample: 'Mia & Leo', kicker: 'Now Showing', color: '#235082', text: '#8a2a24', font: script, dateFont: serif, pal: { card: '#fcf4e3', acc: '#235082' } });
        add('airmail', 'Airmail Love Letter', [TR, 'Valentines', 'Wedding', 'Anniversary'], 'strip4', 'airmail mail post stamp postcard envelope letter love vintage travel',
          { sample: 'Ana & Miguel', kicker: 'With all my love', color: '#f1ebdd', text: '#33302c', font: "'Caveat', cursive", dateFont: mono, pal: { acc: '#c8323b', acc2: '#3c4a72', a: '#c8323b', b: '#3c4a72' } });
        add('velvet', 'Velvet Barcode Ticket', [TR, 'Birthday', 'Debut', 'Corporate'], 'strip4', 'barcode ticket maroon red kraft gold stars event concert',
          { sample: 'Sofia Turns 18', kicker: 'One night only', color: '#6a120f', text: '#3a120e', font: caps, dateFont: sans, pal: { card: '#dcc59b', acc: '#8d1712' } });
        add('stub', 'Special Day Stub', [TR, 'Birthday', 'Graduation', 'Wedding'], 'strip', 'ticket stub barcode maroon white camera hearts special day',
          { sample: 'Special Day', kicker: 'Admit one', color: '#4a090c', text: '#4a090c', font: brush, dateFont: sans, pal: { card: '#ffffff', acc: '#e8557a' } });
        add('bluehour', 'Good Times Blue', [TR, 'Birthday', 'Graduation', 'Corporate'], 'strip', 'bold poster modern blue gradient grain barcode big letters y2k',
          { sample: 'Happy Birthday', kicker: 'only', color: '#1f5cc0', text: '#1b4fae', font: sans, dateFont: sans });
        add('player', 'Now Playing Strip', [TR, 'Birthday', 'Debut', 'Prom', 'Valentines'], 'strip', 'music player song playlist red dark now playing',
          { sample: 'Our Best Night', kicker: 'You & Me', color: '#8f1518', text: '#ffffff', font: sans, dateFont: sans });
        add('frontpage', 'Front Page Strip', ['Newspaper', TR, 'Birthday', 'Corporate'], 'strip', 'newspaper strip news headline masthead front page vintage 2x6',
          { sample: 'The Good Times', kicker: 'Too much fun', color: '#f3f0e8', text: '#15181c', font: abril, dateFont: serif });
        add('breaking', 'Breaking News Strip', ['Newspaper', TR, 'Birthday', 'Corporate'], 'strip', 'breaking news newspaper strip headline worn poster 2x6 cafe',
          { sample: 'Jay Turns Thirty', kicker: 'Everyone was there', color: '#e9e6dc', text: '#2c2d2b', font: tall, dateFont: serif });
        add('candy', 'Candy Stripe Christmas', ['Christmas', 'Kids Party'], 'strip4', 'christmas candy cane stripe gingerbread holly snowman cute red green',
          { sample: 'The Reyes Family', kicker: 'Merry Christmas', color: '#fdfcf5', text: '#3f6b46', font: "'Fredoka', sans-serif", dateFont: sans, pal: { acc: '#bf2432', acc2: '#2f6a45' } });
        var NY = 'New Year';
        add('pennant', 'Golden Pennant New Year', [NY, 'Corporate'], 'strip', 'new year pennant banner gold green confetti fireworks party popper countdown',
          { sample: 'Cheers to Us', kicker: 'Happy New Year', color: '#1c2621', text: '#f1dfa6', font: script, dateFont: sans });
        add('countdown', 'Black Gold Countdown', [NY, 'Corporate'], 'strip4', 'new year eve countdown black gold glitter party',
          { sample: 'Team Sunrise', kicker: 'Countdown Party', color: '#0d0b09', text: '#e9cf87', font: caps, dateFont: sans });
        add('ink', 'Midnight Ink New Year', [NY, 'Minimalist'], 'strip', 'new year black white minimal elegant year stars',
          { sample: 'Cheers to Us', kicker: 'Happy New Year', color: '#0b0b0c', text: '#ffffff', font: script, dateFont: sans });
        add('paper', 'Paper White New Year', [NY, 'Minimalist'], 'strip', 'new year white black minimal elegant year stars',
          { sample: 'Cheers to Us', kicker: 'Happy New Year', color: '#faf9f5', text: '#101012', font: script, dateFont: sans });
        add('bluesparkle', 'Blue Sparkle New Year', [NY, 'Corporate'], 'land3b', 'new year blue sparkle lights silver champagne landscape 4r',
          { sample: 'Cheers to Us', kicker: 'New Year', color: '#0a2a66', text: '#e6f1ff', font: serif, dateFont: sans });
      })();
