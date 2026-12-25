      // =====================================================================
      // Newspaper layouts (kind 'news'): a whole front page with the photos in it.
      // news1..news4 are portrait, A4 shaped (also fit 4R); newsw2 is 6 x 4, sideways.
      // A design is one entry of NP_STYLES; the ready design carries its id in `art` (np-...), so it is saved,
      // synced and restored like any other design. The renter can change the headline ("Small line" field),
      // the newspaper name or a footer @handle ("Receipt note" field), the event name, the date and every other word (Edit text).
      // All newspaper names and stories here are made up.
      // =====================================================================
      var NP_BODY = "Georgia, 'Times New Roman', 'Noto Serif', serif";
      var NP_FONT = {
        black: "'PB Blackletter', 'Playfair Display', Georgia, serif",
        serif: "'Playfair Display', Georgia, serif",
        heavy: "'Abril Fatface', 'Playfair Display', serif",
        cond: "'Bebas Neue', Impact, 'Arial Narrow', sans-serif",
        caps: "'Cinzel', 'Playfair Display', serif",
        sans: "'Inter', 'Manrope', system-ui, sans-serif",
        script: "'Great Vibes', 'Dancing Script', cursive",
        fun: "'Pacifico', 'Dancing Script', cursive",
        hand: "'Caveat', 'Dancing Script', cursive"
      };
      var NP_WEIGHT = { black: '400', serif: '700', heavy: '400', cond: '400', caps: '700', sans: '800', script: '400', fun: '400', hand: '700' };
      // Ask for the lettering up front, so the first page drawn does not use a stand-in font.
      (function () {
        if (typeof document === 'undefined' || !document.fonts || !document.fonts.load) return;
        ["700 40px 'Playfair Display'", "italic 600 40px 'Playfair Display'", "40px 'Abril Fatface'", "40px 'Bebas Neue'",
          "700 40px 'Cinzel'", "40px 'Great Vibes'", "40px 'Pacifico'", "700 40px 'Caveat'", "800 40px 'Inter'"].forEach(function (f) {
            try { document.fonts.load(f).catch(function () { }); } catch (e) { }
          });
      })();

      // Stories. No names in them: a typed event name can be a whole greeting, which reads oddly mid-sentence.
      var NP_COPY = {
        party: [
          'Guests arrived early and stayed late, and nobody seems sorry about it.',
          'Sources near the snack table confirm that the laughter never stopped.',
          'The dance floor opened to a brave few and closed to a standing ovation.',
          'Everyone agreed that the photo booth line was worth every minute.',
          'Organisers say they have never counted so many smiles in one room.',
          'Old friends swapped stories while new friends swapped numbers.',
          'One guest was overheard asking when the next one would be.',
          'Witnesses report at least three group hugs before dessert was served.',
          'The playlist received high praise and two requests for an encore.',
          'By the end of the night, not a single dull moment could be found.'
        ],
        birthday: [
          'The guest of honour was seen beaming from the first balloon to the last slice.',
          'Candles were counted twice and blown out in a single heroic breath.',
          'Experts say the cake was gone in record time, frosting and all.',
          'A wish was made, and those present refuse to say what it was.',
          'The birthday song was sung loudly, proudly and slightly off key.',
          'Presents piled high as friends and family gathered to celebrate.',
          'Guests report that growing older has rarely looked so much fun.',
          'Party hats were worn with great confidence by all ages.',
          'Neighbours confirm that the cheering could be heard down the street.',
          'Plans are already under way to do it all again next year.'
        ],
        wedding: [
          'Two families became one in a day full of happy tears and warm embraces.',
          'The vows were heartfelt, the rings were found and the kiss was applauded.',
          'Guests say the couple could not stop looking at each other all day.',
          'Flowers, fairy lights and good food set a very happy scene.',
          'The first dance left more than one aunt reaching for a tissue.',
          'Toasts were raised to love, patience and sharing the last slice of cake.',
          'Friends travelled near and far to witness the happiest yes of the year.',
          'The newlyweds promise to keep dating each other for life.',
          'Confetti is still being discovered in pockets across town.',
          'Everyone agreed it was a day worth keeping on the front page.'
        ],
        xmas: [
          'Twinkling lights and warm drinks greeted guests as the season came alive.',
          'Santa was reportedly seen near the dessert table checking his list twice.',
          'Carols broke out without warning and nobody tried to stop them.',
          'Gifts were exchanged, bows were worn as hats and joy was widespread.',
          'The festive feast drew praise, seconds and a quiet third helping.',
          'Friends and family gathered close to wish one another a very merry one.',
          'Weather desks forecast heavy laughter with a strong chance of hugs.',
          'Ugly jumpers were judged with the seriousness they deserve.',
          'Reindeer tracks outside have yet to be officially explained.',
          'All present have been confirmed for the nice list, for now.'
        ],
        newyear: [
          'Fireworks lit the sky as the crowd counted down from ten.',
          'Old worries were left at the door and new dreams were welcomed in.',
          'Glasses were raised to good health, good luck and better sleep.',
          'Resolutions were announced with confidence and no written proof.',
          'The first hug of the year was followed closely by the second.',
          'Guests say the new year could not have started any brighter.',
          'Confetti fell, horns sounded and someone started dancing again.',
          'Forecasters predict twelve months of fresh chances and happy news.',
          'Midnight snacks disappeared well before the clock struck one.',
          'Everyone agreed to meet again, same time, next year.'
        ],
        valentine: [
          'Love was clearly in the air, and witnesses say it was contagious.',
          'Roses changed hands while cheeks turned a matching shade of pink.',
          'Sweet notes were passed, read twice and tucked safely into pockets.',
          'Experts confirm that holding hands remains as popular as ever.',
          'Couples and best friends alike came along to celebrate.',
          'Chocolates were shared, although some more evenly than others.',
          'One admirer was heard practising a speech near the photo booth.',
          'Hearts skipped a beat and have since returned to normal.',
          'Cupid declined to comment but was seen smiling at the scene.',
          'The evening ended the way the best stories do, happily.'
        ]
      };

      // o: story pool · c: page design · n: newspaper name · mf: name lettering · tone: photo colouring (bw, sepia, color)
      // h: headline · s: line under it · cap: photo caption · nm: sample event name · hd: column titles · orn: little drawings
      var NP_STYLES = {};
      (function () {
        var put = function (id, o) { NP_STYLES['np-' + id] = o; };
        // ---- Birthday ----
        put('bday-bugle', { o: 'birthday', c: 'broadsheet', lay: 'news4', n: 'The Birthday Bugle', mf: 'black', paper: '#f7f4ea', ink: '#16130e', acc: '#16130e', tone: 'bw', h: 'THE PARTY OF THE YEAR', s: 'Guests report record smiles as the celebration rolls on', cap: 'Pictured: the stars of the day, caught on camera.', nm: 'Happy 7th, Mia', hd: ['Cake Watch', 'Dance Floor', 'Best Wishes'], orn: 'balloons', mt: 'All the cake that is fit to print' });
        put('cake-chronicle', { o: 'birthday', c: 'extra', lay: 'news2', n: 'The Cake Chronicle', mf: 'black', paper: '#eddfc0', ink: '#38240f', acc: '#8a3b1c', tone: 'sepia', h: 'ANOTHER YEAR BOLDER', s: 'Town agrees this one deserves a second slice', cap: 'A rare photograph of pure birthday joy.', nm: 'Lola Remy turns 70', hd: ['The Wish', 'The Crowd'], orn: 'stars' });
        put('party-pop', { o: 'birthday', c: 'tabloid', lay: 'news2', n: 'PARTY POP!', mf: 'cond', paper: '#fffdf8', ink: '#181226', acc: '#e0367b', tone: 'color', h: 'BIRTHDAY BASH BREAKS RECORDS', s: 'Too much fun reported, police of boredom left empty handed', cap: '', nm: 'Jake is 21!', hd: ['Cake', 'Gifts', 'Games'], orn: 'confetti', burst: 'WOW!' });
        put('wish-weekly', { o: 'birthday', c: 'weekend', lay: 'news1', n: 'Wish Weekly', mf: 'serif', paper: '#ffffff', ink: '#1d1b1a', acc: '#c8553d', tone: 'color', h: 'Make a wish, then make it a party', s: '', cap: '', nm: 'Sofia', hd: ['The candles', 'The playlist', 'The hugs'], orn: 'stars' });
        put('candle-courier', { o: 'birthday', c: 'sidebar', lay: 'news3', n: 'The Candle Courier', mf: 'black', paper: '#f5f2e8', ink: '#141414', acc: '#141414', tone: 'bw', h: 'EVERY CANDLE COUNTED', s: 'Family gathers for a day that will be talked about for weeks', cap: 'The celebrant and company, moments before the cake.', nm: "Andrei's 1st Birthday", hd: ['Cake Report', 'First Guests', 'Party Games'], orn: 'balloons', ads: [['WANTED', 'More balloons and one brave singer'], ['LOST', 'All sense of bedtime'], ['FOUND', 'The best party in town'], ['FREE', 'Hugs for the birthday star']] });
        put('balloon-post', { o: 'birthday', c: 'scrapbook', lay: 'news3', n: 'The Balloon Post', mf: 'fun', paper: '#eef6fb', ink: '#20344a', acc: '#e5574f', tone: 'color', h: 'Up, up and one year older!', s: 'Notes from the happiest day on the calendar', cap: '', nm: 'Baby Lia', hd: ['Today we loved', 'Next year'], orn: 'balloons' });
        put('confetti-dispatch', { o: 'birthday', c: 'mosaic', lay: 'news4', n: 'The Confetti Dispatch', mf: 'caps', paper: '#fbf8f1', ink: '#1a1720', acc: '#7a4fc0', tone: 'color', h: 'The Birthday in Four Frames', s: 'Our cameras followed the fun from start to finish', cap: '', nm: 'Ella turns Ten', hd: ['Arrivals', 'The Cake', 'Group Shot', 'Last Dance'], orn: 'confetti' });
        put('milestone-ledger', { o: 'birthday', c: 'ledger', lay: 'news2', n: 'THE MILESTONE LEDGER', mf: 'serif', paper: '#f7dcc6', ink: '#1f1a17', acc: '#1c7a4d', tone: 'bw', h: 'Birthday Stocks Soar to New Highs', s: 'Analysts blame the cake', cap: '', nm: 'Mr. Santos at 50', hd: ['Market Mood', 'Outlook'], orn: 'stars', tick: ['SMILES ▲ 248%', 'CAKE ▲ 12', 'HUGS ▲ 99', 'WRINKLES ► 0', 'DANCING ▲ 64%'], idx: [['Smiles', '+248%'], ['Candles', '+1'], ['Cake', '-100%'], ['Gifts', '+37'], ['Naps', '-12%']], chart: 'HAPPINESS INDEX' });
        put('surprise-telegraph', { o: 'birthday', c: 'land-broadsheet', lay: 'newsw2', n: 'The Surprise Telegraph', mf: 'black', paper: '#f6f3e9', ink: '#15130f', acc: '#15130f', tone: 'bw', h: 'SURPRISE! IT WORKED', s: 'Honoree claims to have suspected nothing', cap: '', nm: 'Happy Birthday, Dad', hd: ['The Plan', 'The Reveal', 'The Cake', 'The Aftermath'], orn: 'stars' });
        put('happy-day-herald', { o: 'birthday', c: 'land-column', lay: 'newsw2', n: 'Happy Day Herald', mf: 'heavy', paper: '#fff6ec', ink: '#2a1b16', acc: '#d9622b', tone: 'color', h: 'Best Day Ever, Say Sources', s: 'Cake, games and a room full of favourite people', cap: '', nm: 'Twins turn Five', hd: ['Inside'], orn: 'balloons' });
        // ---- Christmas ----
        put('north-pole-post', { o: 'xmas', c: 'broadsheet', lay: 'news3', n: 'The North Pole Post', mf: 'black', paper: '#f6f3ea', ink: '#15130f', acc: '#9d1c24', tone: 'bw', h: 'SANTA SPOTTED AT PARTY', s: 'Witnesses say he stayed for dessert and two photos', cap: 'Exclusive: merry faces captured before the reindeer called.', nm: 'The Reyes Christmas', hd: ['Sleigh News', 'Feast Desk', 'Nice List'], orn: 'holly', mt: 'Delivering good tidings nightly' });
        put('mistletoe-chronicle', { o: 'xmas', c: 'portrait', lay: 'news1', n: 'The Mistletoe Chronicle', mf: 'caps', paper: '#f8f4ea', ink: '#14332a', acc: '#8f1d22', tone: 'color', h: 'A VERY MERRY GATHERING', s: '', cap: '', nm: 'With Love, The Cruz Family', hd: ['Under the Tree', 'At the Table'], orn: 'holly' });
        put('jingle', { o: 'xmas', c: 'tabloid', lay: 'news1', n: 'JINGLE!', mf: 'cond', paper: '#fffaf2', ink: '#14120f', acc: '#c4161c', tone: 'color', h: 'CHRISTMAS JOY AT ALL TIME HIGH', s: 'Officials urge citizens to keep singing', cap: '', nm: 'Merry Christmas!', hd: ['Gifts', 'Carols', 'Ham'], orn: 'snow', burst: 'HO HO!' });
        put('holly-gazette', { o: 'xmas', c: 'extra', lay: 'news2', n: 'The Holly Times', mf: 'black', paper: '#ecdfc2', ink: '#2f2412', acc: '#8a1f1f', tone: 'sepia', h: 'SNOW NEWS IS GOOD NEWS', s: 'An old fashioned Christmas returns to town', cap: 'From our winter archive, taken tonight.', nm: 'Noche Buena', hd: ['By the Fire', 'Carol Singers'], orn: 'holly' });
        put('reindeer-report', { o: 'xmas', c: 'sidebar', lay: 'news3', n: 'The Reindeer Report', mf: 'black', paper: '#f4f1e7', ink: '#111111', acc: '#1f5b3c', tone: 'bw', h: 'ALL REINDEER ACCOUNTED FOR', s: 'Christmas party goes ahead as planned', cap: 'Spirits were high and so was the tree.', nm: 'Office Christmas Party', hd: ['Sleigh Traffic', 'Gift Exchange', 'Best Jumper'], orn: 'snow', ads: [['WANTED', 'One elf, must enjoy wrapping'], ['LOST', 'Diet plans, last seen at dinner'], ['FOUND', 'Christmas spirit, plenty of it'], ['FOR SALE', 'Slightly used mistletoe']] });
        put('snowfall-weekly', { o: 'xmas', c: 'weekend', lay: 'news2', n: 'Snowfall Weekly', mf: 'serif', paper: '#f4f8fb', ink: '#17263a', acc: '#3a6ea5', tone: 'color', h: 'Warm hearts on a cool December night', s: '', cap: '', nm: 'Winter Social', hd: ['The lights', 'The carols', 'The cocoa'], orn: 'snow' });
        put('carol-courier', { o: 'xmas', c: 'mosaic', lay: 'news4', n: 'The Carol Courier', mf: 'caps', paper: '#fbf7ee', ink: '#1e2b22', acc: '#b02a2a', tone: 'color', h: 'Twelve Smiles of Christmas', s: 'A season remembered in pictures', cap: '', nm: 'Barangay Christmas Night', hd: ['The Arrival', 'The Toast', 'The Games', 'The Goodbye'], orn: 'holly' });
        put('nice-list-ledger', { o: 'xmas', c: 'ledger', lay: 'news2', n: 'THE NICE LIST LEDGER', mf: 'serif', paper: '#f7ddca', ink: '#1c1a17', acc: '#1c7a4d', tone: 'bw', h: 'Nice List Hits All Time High', s: 'Coal prices fall as behaviour improves', cap: '', nm: 'Year End Christmas', hd: ['Market Mood', 'Outlook'], orn: 'holly', tick: ['CHEER ▲ 312%', 'COOKIES ▼ 48', 'CAROLS ▲ 12', 'COAL ▼ 90%', 'HUGS ▲ 120'], idx: [['Cheer', '+312%'], ['Cookies', '-48'], ['Carols', '+12'], ['Coal', '-90%'], ['Ham', '+2']], chart: 'MERRIMENT INDEX' });
        put('sleigh-bell', { o: 'xmas', c: 'land-broadsheet', lay: 'newsw2', n: 'The Sleigh Bell Press', mf: 'black', paper: '#f6f3ea', ink: '#15130f', acc: '#9d1c24', tone: 'bw', h: 'MERRY AND VERY BRIGHT', s: 'Town celebrates with lights, laughter and leftovers', cap: '', nm: 'Christmas at the Garcias', hd: ['Weather', 'The Feast', 'Gifts', 'Late Night'], orn: 'snow' });
        put('merry-times', { o: 'xmas', c: 'land-tabloid', lay: 'newsw2', n: 'MERRY NEWS', mf: 'cond', paper: '#fffaf2', ink: '#13241c', acc: '#146b45', tone: 'color', h: 'TREE LIT, HEARTS FULL', s: '', cap: '', nm: 'Happy Holidays', hd: [], orn: 'holly' });
        // ---- New Year ----
        put('midnight-edition', { o: 'newyear', c: 'banner', lay: 'news3', n: 'The Midnight Edition', mf: 'black', paper: '#f5f1e6', ink: '#12121a', acc: '#e8c56a', dark: '#111327', tone: 'bw', h: 'HELLO, NEW YEAR!', s: 'Crowd counts down and cheers on cue', cap: '', nm: "New Year's Eve Party", hd: ['The Countdown', 'Resolutions', 'First Dance'], orn: 'fireworks' });
        put('countdown-courier', { o: 'newyear', c: 'broadsheet', lay: 'news4', n: 'The Countdown Courier', mf: 'black', paper: '#f7f4ea', ink: '#131313', acc: '#131313', tone: 'bw', h: 'TEN, NINE, EIGHT... CHEERS!', s: 'The year begins with a room full of favourite faces', cap: 'Pictured seconds after midnight.', nm: 'Welcome, New Year', hd: ['Midnight', 'Fireworks', 'What Is Next'], orn: 'fireworks' });
        put('cheers-tabloid', { o: 'newyear', c: 'tabloid', lay: 'news2', n: 'CHEERS!', mf: 'cond', paper: '#fbf7ec', ink: '#141210', acc: '#a67c1e', tone: 'color', h: 'WHAT A WAY TO START THE YEAR', s: 'Sleep cancelled until further notice', cap: '', nm: 'Cheers to the New Year', hd: ['Toasts', 'Fireworks', 'Food'], orn: 'fireworks', burst: 'BANG!' });
        put('first-day', { o: 'newyear', c: 'extra', lay: 'news1', n: 'The First Day Journal', mf: 'black', paper: '#eadcb9', ink: '#2c1f0d', acc: '#7b4a12', tone: 'sepia', h: 'A NEW CHAPTER OPENS', s: 'Good fortune expected for all who attended', cap: 'Turn the page: the year is young.', nm: 'Family Reunion', hd: ['Old Year', 'New Hopes'], orn: 'stars' });
        put('resolution-report', { o: 'newyear', c: 'sidebar', lay: 'news3', n: 'The Resolution Report', mf: 'serif', paper: '#f6f4ee', ink: '#101014', acc: '#2d4f9e', tone: 'bw', h: 'RESOLUTIONS MADE, SOME KEPT', s: 'Experts give the new diet until Tuesday', cap: 'Full of hope and full of food.', nm: 'Company Year End', hd: ['Top Goals', 'Toast of Night', 'Forecast'], orn: 'stars', ads: [['WANTED', 'A gym buddy who cancels'], ['LOST', 'Last year, not missed'], ['FOUND', 'Twelve fresh months'], ['OFFER', 'Free advice after midnight']] });
        put('fresh-start', { o: 'newyear', c: 'weekend', lay: 'news1', n: 'Fresh Start', mf: 'serif', paper: '#fffdf9', ink: '#17171c', acc: '#8b6a2b', tone: 'bw', h: 'Three hundred and sixty five new chances', s: '', cap: '', nm: 'New Beginnings', hd: ['The dream', 'The plan', 'The people'], orn: 'stars' });
        put('sparkler-stories', { o: 'newyear', c: 'mosaic', lay: 'news4', n: 'Sparkler Stories', mf: 'heavy', paper: '#f7f5ff', ink: '#181438', acc: '#5a43c6', tone: 'color', h: 'The Night in Pictures', s: 'From the first toast to the last firework', cap: '', nm: 'Countdown Night', hd: ['Before', 'The Toast', 'Midnight', 'After'], orn: 'fireworks' });
        put('fortune-ledger', { o: 'newyear', c: 'ledger', lay: 'news2', n: 'THE FORTUNE LEDGER', mf: 'serif', paper: '#f6e0c8', ink: '#1b1813', acc: '#a4741a', tone: 'bw', h: 'Good Luck Forecast Looks Strong', s: 'Twelve round fruits sell out before midnight', cap: '', nm: 'Year of Blessings', hd: ['Market Mood', 'Outlook'], orn: 'stars', tick: ['LUCK ▲ 88%', 'HOPE ▲ 365', 'SLEEP ▼ 70%', 'NOISE ▲ 110', 'JOY ▲ 94%'], idx: [['Luck', '+88%'], ['Hope', '+365'], ['Sleep', '-70%'], ['Noise', '+110'], ['Joy', '+94%']], chart: 'FORTUNE INDEX' });
        put('firework-post', { o: 'newyear', c: 'land-column', lay: 'newsw2', n: 'The Firework Post', mf: 'black', paper: '#f4f1e8', ink: '#111118', acc: '#7a5a12', tone: 'bw', h: 'SKY PUTS ON A SHOW', s: 'Guests declare it the best countdown yet', cap: '', nm: 'Happy New Year', hd: ['Inside'], orn: 'fireworks' });
        put('twelve-oclock', { o: 'newyear', c: 'land-tabloid', lay: 'newsw2', n: "TWELVE O'CLOCK", mf: 'cond', paper: '#f8f5ea', ink: '#0f1022', acc: '#1c1f4a', tone: 'color', h: 'HERE WE GO AGAIN!', s: '', cap: '', nm: 'Cheers, everyone', hd: [], orn: 'fireworks' });
        // ---- Valentine's ----
        put('love-letter-news', { o: 'valentine', c: 'broadsheet', lay: 'news3', n: 'The Love Letter', mf: 'black', paper: '#f8f1ee', ink: '#1d1012', acc: '#a3152f', tone: 'bw', h: 'IT IS OFFICIAL: LOVE WINS', s: 'Hearts across the room report feeling very full', cap: 'Caught in the act of being adorable.', nm: 'Ana & Miguel', hd: ['Sweet Talk', 'Date Night', 'Heart Desk'], orn: 'hearts', mt: 'Printed with love' });
        put('sweetheart-journal', { o: 'valentine', c: 'portrait', lay: 'news1', n: 'The Sweetheart Journal', mf: 'caps', paper: '#fdf4f2', ink: '#4a1420', acc: '#b3364e', tone: 'color', h: 'TWO HEARTS, ONE FRAME', s: '', cap: '', nm: 'Kyle + Jess', hd: ['How It Began', 'What Is Next'], orn: 'hearts' });
        put('xoxo', { o: 'valentine', c: 'tabloid', lay: 'news1', n: 'XOXO', mf: 'cond', paper: '#fff8f8', ink: '#250a12', acc: '#e11d55', tone: 'color', h: 'SPOTTED: THE CUTEST PAIR IN TOWN', s: 'Friends say they saw it coming', cap: '', nm: 'Be My Valentine', hd: ['Roses', 'Chocolates', 'Letters'], orn: 'hearts', burst: 'LOVE!' });
        put('cupid-courier', { o: 'valentine', c: 'extra', lay: 'news2', n: "Cupid's Courier", mf: 'black', paper: '#efdcc2', ink: '#3a1d14', acc: '#8f2232', tone: 'sepia', h: 'CUPID STRIKES AGAIN', s: 'Arrow found near the dessert table', cap: 'A romance for the history books.', nm: 'Forever Us', hd: ['First Glance', 'True Love'], orn: 'hearts' });
        put('heartbeat-herald', { o: 'valentine', c: 'sidebar', lay: 'news3', n: 'The Heartbeat Herald', mf: 'black', paper: '#f7f2ef', ink: '#150f10', acc: '#a3152f', tone: 'bw', h: 'HEARTS SKIP A BEAT', s: 'Valentine celebration leaves guests glowing', cap: 'Love, photographed at close range.', nm: "Valentine's Night", hd: ['Love Meter', 'Sweetest Note', 'Forecast'], orn: 'hearts', ads: [['WANTED', 'Someone to share fries with'], ['LOST', 'One heart, keep it'], ['FOUND', 'The one, at table five'], ['FREE', 'Forehead kisses']] });
        put('amour-weekly', { o: 'valentine', c: 'weekend', lay: 'news2', n: 'Amour', mf: 'serif', paper: '#fffaf9', ink: '#2a0f16', acc: '#c1315a', tone: 'color', h: 'The little things that say I love you', s: '', cap: '', nm: 'Bea & Marco', hd: ['The roses', 'The dinner', 'The song'], orn: 'hearts' });
        put('date-night-diaries', { o: 'valentine', c: 'scrapbook', lay: 'news3', n: 'Date Night Diaries', mf: 'script', paper: '#fde8ea', ink: '#5a1826', acc: '#cc2f55', tone: 'color', h: 'A page from our favourite day', s: 'Keep this one somewhere safe', cap: '', nm: 'You & Me', hd: ['I love how', 'Next date'], orn: 'hearts' });
        put('romance-ledger', { o: 'valentine', c: 'ledger', lay: 'news2', n: 'THE ROMANCE LEDGER', mf: 'serif', paper: '#f8dccf', ink: '#21130f', acc: '#b3243f', tone: 'bw', h: 'Love Stocks Surge Overnight', s: 'Florists and chocolatiers report a record day', cap: '', nm: 'Year Five Together', hd: ['Market Mood', 'Outlook'], orn: 'hearts', tick: ['LOVE ▲ 214%', 'ROSES ▲ 120', 'KILIG ▲ 99%', 'TAMPO ▼ 80%', 'HUGS ▲ 1000'], idx: [['Love', '+214%'], ['Roses', '+120'], ['Kilig', '+99%'], ['Tampo', '-80%'], ['Hugs', '+1000']], chart: 'AFFECTION INDEX' });
        put('rose-post', { o: 'valentine', c: 'land-broadsheet', lay: 'newsw2', n: 'The Rose Post', mf: 'black', paper: '#f8f0ed', ink: '#1e1012', acc: '#a3152f', tone: 'bw', h: 'LOVE IS IN THE AIR', s: 'Forecasters see no sign of it clearing', cap: '', nm: 'Paolo & Trish', hd: ['The Look', 'The Roses', 'The Promise', 'The Ending'], orn: 'hearts' });
        put('crush-chronicle', { o: 'valentine', c: 'land-column', lay: 'newsw2', n: 'The Crush Chronicle', mf: 'heavy', paper: '#fff1f3', ink: '#3b0d1a', acc: '#d6336c', tone: 'color', h: 'He Said Yes, She Said Cheese', s: 'A love story told in two frames', cap: '', nm: 'Happy Hearts Day', hd: ['Inside'], orn: 'hearts' });
        // ---- Weddings and other parties ----
        put('wedding-chronicle', { o: 'wedding', c: 'broadsheet', lay: 'news4', n: 'The Wedding Chronicle', mf: 'black', paper: '#f7f4ec', ink: '#161410', acc: '#161410', tone: 'bw', h: 'THEY SAID "I DO"', s: 'A celebration of love, family and very good dancing', cap: 'The newlyweds, moments after the ceremony.', nm: 'Camille & Joshua', hd: ['The Ceremony', 'The Reception', 'Well Wishes'], orn: 'rings' });
        put('vow-journal', { o: 'wedding', c: 'portrait', lay: 'news1', n: 'The Vow Journal', mf: 'caps', paper: '#faf7f0', ink: '#22201c', acc: '#8a744a', tone: 'bw', h: 'HAPPILY EVER AFTER BEGINS', s: '', cap: '', nm: 'Elena & Daniel', hd: ['Our Story', 'Thank You'], orn: 'rings' });
        put('just-married', { o: 'wedding', c: 'land-broadsheet', lay: 'newsw2', n: 'Just Married', mf: 'black', paper: '#f7f4ec', ink: '#14120f', acc: '#14120f', tone: 'bw', h: 'THE BEST DAY OF OUR LIVES', s: 'Read all about the happiest couple in town', cap: '', nm: 'Mr. & Mrs. Reyes', hd: ['The Vows', 'The Feast', 'The Dance', 'The Send Off'], orn: 'rings' });
        put('ever-after', { o: 'wedding', c: 'weekend', lay: 'news2', n: 'Ever After', mf: 'serif', paper: '#fffdf9', ink: '#24201c', acc: '#9c7a52', tone: 'color', h: 'A love story worth the front page', s: '', cap: '', nm: 'Grace & Nathan', hd: ['The venue', 'The flowers', 'The vows'], orn: 'rings' });
        put('anniversary-herald', { o: 'wedding', c: 'extra', lay: 'news2', n: 'The Anniversary Herald', mf: 'black', paper: '#ecdcb6', ink: '#34230c', acc: '#8a6414', tone: 'sepia', h: 'STILL IN LOVE', s: 'Couple proves that good things last', cap: 'Then and now, the same smile.', nm: 'Tess & Ramon, 25 Years', hd: ['Silver Story', 'The Secret'], orn: 'rings' });
        put('debut-dispatch', { o: 'birthday', c: 'portrait', lay: 'news1', n: 'The Debut Dispatch', mf: 'caps', paper: '#fbf3f3', ink: '#3c1a22', acc: '#a8743c', tone: 'color', h: 'EIGHTEEN AND RADIANT', s: '', cap: '', nm: 'Isabella at Eighteen', hd: ['18 Roses', '18 Candles'], orn: 'stars' });
        put('baby-bulletin', { o: 'party', c: 'scrapbook', lay: 'news3', n: 'The Baby Bulletin', mf: 'fun', paper: '#f3f8f1', ink: '#2c4a3a', acc: '#d9785b', tone: 'color', h: 'Hello, little one!', s: 'The newest headline in the family', cap: '', nm: 'Baby Theo', hd: ['Guess who', 'Wishes'], orn: 'balloons' });
        put('blessing-courier', { o: 'party', c: 'mosaic', lay: 'news4', n: 'The Blessing Courier', mf: 'caps', paper: '#f7f9fc', ink: '#1f2d46', acc: '#4a76b8', tone: 'color', h: 'A Day of Blessings', s: 'Family and godparents gather in joy', cap: '', nm: 'Christening of Luca', hd: ['The Blessing', 'The Godparents', 'The Family', 'The Feast'], orn: 'stars' });
        put('campus-dispatch', { o: 'party', c: 'sidebar', lay: 'news3', n: 'The Campus Dispatch', mf: 'black', paper: '#f5f2e8', ink: '#111111', acc: '#7a1f2b', tone: 'bw', h: 'THEY MADE IT!', s: 'Graduates celebrate as sleepless nights officially end', cap: 'The batch, all smiles and no more deadlines.', nm: 'Batch 2027 Graduation', hd: ['Honours', 'Thank You Notes', 'Next Stop'], orn: 'cap', ads: [['WANTED', 'First job, with snacks'], ['LOST', 'Thesis stress'], ['FOUND', 'A bright future'], ['THANKS', 'Mum and Dad']] });
        put('company-ledger', { o: 'party', c: 'ledger', lay: 'news2', n: 'THE COMPANY LEDGER', mf: 'serif', paper: '#f7ddc9', ink: '#181a22', acc: '#1c5f9e', tone: 'bw', h: 'Team Delivers Its Best Year Yet', s: 'Morale climbs after one very good party', cap: '', nm: 'Annual Awards Night', hd: ['Market Mood', 'Outlook'], orn: 'stars', tick: ['MORALE ▲ 180%', 'TARGETS ▲ 112%', 'MEETINGS ▼ 100%', 'SNACKS ▲ 45', 'TEAMWORK ▲ 99%'], idx: [['Morale', '+180%'], ['Targets', '+112%'], ['Meetings', '-100%'], ['Snacks', '+45'], ['Teamwork', '+99%']], chart: 'TEAM SPIRIT' });
        put('little-explorer', { o: 'party', c: 'tabloid', lay: 'news1', n: 'KIDS NEWS', mf: 'cond', paper: '#fffdf0', ink: '#17233f', acc: '#1c8fd6', tone: 'color', h: 'SUPER KID SAVES THE PARTY', s: 'Grown ups could not keep up', cap: '', nm: 'Captain Enzo', hd: ['Games', 'Loot Bags', 'Cake'], orn: 'stars', burst: 'POW!' });
      })();

      function npStyleId() {
        for (var i = 0; i < themeArt.length; i++) if (NP_STYLES[themeArt[i]]) return themeArt[i];
        return '';
      }
      // The plain page used when a newspaper layout is picked without a newspaper design.
      function npDefaultStyle() {
        return { o: 'party', c: 'broadsheet', n: 'The Daily Snapshot', mf: 'black', paper: '#f7f5ee', ink: '#141414', acc: '#141414', tone: 'bw', h: 'THE PARTY OF THE YEAR', s: 'Guests report record smiles as the celebration rolls on', cap: 'Pictured: the stars of the night, caught on camera.', nm: 'Your Event Name', hd: ['Party Watch', 'Dance Floor', 'Best Wishes'], orn: '' };
      }

      // ---- Drawing helpers ----
      function npFont(sizePx, fam, weight, italic) { return (italic ? 'italic ' : '') + (weight || '400') + ' ' + Math.round(sizePx) + 'px ' + fam; }
      // The page's own words go through npSay, so the renter can change them (ui/design-words.js). npOwn: texts the renter typed in the
      // name, headline and note fields; those are printed as they are. npRaw paints a text that was already looked up.
      var npOwn = Object.create(null), npW = 1240, npH = 1754;
      function npSay(t) { t = t || ''; return !t || npOwn[t] ? t : rtText(t); }
      function npMine(t) { if (t) npOwn[t] = npOwn[t.toUpperCase()] = true; return t; }
      function npRaw(ctx, text, x, y, font, color, align) {
        ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align || 'center'; ctx.fillText(text, x, y);
        rtMark(text, y / npH, x / npW);
      }
      // maxW: the room of a text that shares its line (used only when the renter changed it).
      function npText(ctx, text, x, y, font, color, align, maxW) {
        text = npSay(text);
        if (rtEdited[text]) {
          var room = maxW || (align === 'left' || align === 'right' ? npW * 0.44 : 2 * Math.min(x, npW - x) - 100);
          ctx.font = font;
          var w = ctx.measureText(text).width;
          if (w > room) font = font.replace(/([\d.]+)px/, function (m, px) { return Math.max(1, Math.floor(px * room / w * 10) / 10) + 'px'; });
        }
        npRaw(ctx, text, x, y, font, color, align);
      }
      var NP_SCRIPT = /Great Vibes|Alex Brush|Allura|Sacramento|Parisienne|Italianno|Tangerine/;
      // One line shrunk until it fits maxW. Returns the size used.
      function npFitLine(ctx, text, x, y, fam, weight, max, maxW, color, align, italic) {
        text = npSay(text);
        var s = NP_SCRIPT.test(fam) ? Math.round(max * 1.22) : max;
        for (; s > (rtEdited[text] ? 4 : 10); s -= 2) { ctx.font = npFont(s, fam, weight, italic); if (ctx.measureText(text).width <= maxW) break; }
        npRaw(ctx, text, x, y, npFont(s, fam, weight, italic), color, align);
        return s;
      }
      function npWrap(ctx, text, maxW) {
        var words = String(text).split(/\s+/).filter(Boolean), lines = [], cur = '';
        words.forEach(function (w) {
          var next = cur ? cur + ' ' + w : w;
          if (cur && ctx.measureText(next).width > maxW) { lines.push(cur); cur = w; } else cur = next;
        });
        if (cur) lines.push(cur);
        return lines;
      }
      // Headline: the biggest size that fits maxLines. top is the top of the first line. Returns the bottom.
      function npHead(ctx, text, x, top, maxW, fam, weight, max, min, maxLines, color, align, italic) {
        text = npSay(text);
        if (!text) return top;
        if (rtEdited[text]) min = Math.min(min, 12);           // the renter's own words are made smaller, never cut off
        if (NP_SCRIPT.test(fam)) max = Math.round(max * 1.22);
        var s = max, lines;
        if (maxLines > 1) {
          for (var one = max; one >= Math.max(min, max * 0.76); one -= 3) {
            ctx.font = npFont(one, fam, weight, italic);
            if (ctx.measureText(text).width <= maxW) { npRaw(ctx, text, x, top + one * 0.86, npFont(one, fam, weight, italic), color, align); return top + one * 1.08; }
          }
        }
        for (; s >= min; s -= 3) {
          ctx.font = npFont(s, fam, weight, italic);
          lines = npWrap(ctx, text, maxW);
          if (lines.length <= maxLines && lines.every(function (l) { return ctx.measureText(l).width <= maxW; })) break;
        }
        if (s < min) { s = min; ctx.font = npFont(s, fam, weight, italic); lines = npWrap(ctx, text, maxW).slice(0, maxLines); }
        var lh = s * 1.08;
        lines.forEach(function (l, i) { npRaw(ctx, l, x, top + s * 0.86 + i * lh, npFont(s, fam, weight, italic), color, align); });
        return top + lines.length * lh;
      }
      function npRule(ctx, x, y, w, t, color) { ctx.fillStyle = color; ctx.fillRect(x, y, w, t); }
      function npSpaced(ctx, text, cx, y, font, color, sp) {
        text = npSay(text); sp = sp || 0;
        ctx.font = font;
        if (rtEdited[text]) {
          var w = ctx.measureText(text).width + sp * text.length, room = 2 * Math.min(cx, npW - cx) - 60;
          if (w > room) { ctx.font = font.replace(/([\d.]+)px/, function (m, px) { return Math.max(1, Math.floor(px * room / w * 10) / 10) + 'px'; }); sp = sp * room / w; }
        }
        ctx.fillStyle = color; ctx.textAlign = 'center';
        drawSpaced(ctx, text, cx, y, sp);
        rtMark(text, y / npH);
      }
      // A newspaper column: a small title, then justified text filling the height.
      function npColumn(ctx, x, y, w, h, title, text, C, size) {
        size = size || 19;
        var yy = y;
        if (title) {
          npFitLine(ctx, title.toUpperCase(), x, yy + 22, NP_FONT.serif, '700', 23, w, lumOf(C.acc) > 0.5 ? C.ink : C.acc, 'left');
          if (rtLog && rtLog.length) rtLog[rtLog.length - 1].head = true;      // Edit text lists a column's title before its story
          yy += 34;
        }
        ctx.font = npFont(size, NP_BODY);
        rtMark('', (yy + size) / npH, (x + w / 2) / npW);
        while (rtEdited[text] && size > 9 && npWrap(ctx, text, w).length > Math.floor((y + h - yy) / (size * 1.36))) { size -= 1; ctx.font = npFont(size, NP_BODY); }
        var lines = npWrap(ctx, text, w), lh = size * 1.36, room = Math.max(1, Math.floor((y + h - yy) / lh));
        var cut = lines.length > room;
        lines = lines.slice(0, room);
        ctx.fillStyle = C.ink; ctx.textAlign = 'left';
        lines.forEach(function (ln, i) {
          var by = yy + size + i * lh, last = i === lines.length - 1;
          if (cut && last) {
            var ws = ln.split(' ');
            while (ws.length > 1 && ctx.measureText(ws.join(' ') + '… see p.2').width > w) ws.pop();
            ctx.fillText(ws.join(' ') + '… see p.2', x, by);
            return;
          }
          var words = ln.split(' ');
          var used = words.reduce(function (a, wd) { return a + ctx.measureText(wd).width; }, 0);
          var gap = words.length > 1 ? (w - used) / (words.length - 1) : 0;
          if (last || gap > size || gap < 0) { ctx.fillText(ln, x, by); return; }
          var xx = x;
          words.forEach(function (wd) { ctx.fillText(wd, xx, by); xx += ctx.measureText(wd).width + gap; });
        });
      }
      // short: only the first sentence. more: a second story joined to it, for a tall column.
      function npStory(C, offset, short, more) {
        var pool = NP_COPY[C.st.o] || NP_COPY.party;
        var one = function (n) { for (var out = [], i = 0; i < 8; i++) out.push(pool[(C.seed + n * 3 + i) % pool.length]); return out.join(' '); };
        var auto = one(offset) + (more ? ' ' + one(more) : '');
        return npMine(rtStory(offset, short ? auto.split('. ')[0] + '.' : auto));
      }

      // ---- Little drawings ----
      function npHeart(ctx, x, y, r, color) {
        ctx.fillStyle = color; ctx.beginPath();
        ctx.moveTo(x, y + r);
        ctx.bezierCurveTo(x - r * 1.5, y, x - r * 0.9, y - r * 1.15, x, y - r * 0.35);
        ctx.bezierCurveTo(x + r * 0.9, y - r * 1.15, x + r * 1.5, y, x, y + r);
        ctx.fill();
      }
      function npStar(ctx, x, y, r, points, inner, color) {
        ctx.fillStyle = color; ctx.beginPath();
        for (var i = 0; i < points * 2; i++) {
          var a = -Math.PI / 2 + i * Math.PI / points, rr = i % 2 ? r * inner : r;
          var px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
          if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
        }
        ctx.closePath(); ctx.fill();
      }
      function npOrn(ctx, kind, x, y, r, color) {
        ctx.save();
        ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = Math.max(1.5, r * 0.07); ctx.lineCap = 'round';
        if (kind === 'hearts') { npHeart(ctx, x - r * 0.2, y, r * 0.62, color); npHeart(ctx, x + r * 0.55, y - r * 0.45, r * 0.34, color); }
        else if (kind === 'balloons') {
          [[-0.34, -0.18, 0.44], [0.36, -0.38, 0.38], [0.12, 0.16, 0.34]].forEach(function (b) {
            var bx = x + b[0] * r, by = y + b[1] * r, br = b[2] * r;
            ctx.beginPath(); ctx.ellipse(bx, by, br * 0.82, br, 0, 0, Math.PI * 2); ctx.stroke();
            ctx.beginPath(); ctx.ellipse(bx - br * 0.28, by - br * 0.35, br * 0.14, br * 0.24, 0.5, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath(); ctx.moveTo(bx, by + br); ctx.quadraticCurveTo(bx - r * 0.2, by + br + r * 0.25, x, y + r * 0.95); ctx.stroke();
          });
        } else if (kind === 'snow') {
          for (var i = 0; i < 6; i++) {
            var a = i * Math.PI / 3, ca = Math.cos(a), sa = Math.sin(a);
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + ca * r * 0.85, y + sa * r * 0.85); ctx.stroke();
            [-1, 1].forEach(function (s) {
              ctx.beginPath(); ctx.moveTo(x + ca * r * 0.5, y + sa * r * 0.5);
              ctx.lineTo(x + Math.cos(a + s * 0.45) * r * 0.75, y + Math.sin(a + s * 0.45) * r * 0.75); ctx.stroke();
            });
          }
        } else if (kind === 'holly') {
          [-1, 1].forEach(function (side) {
            ctx.save(); ctx.translate(x, y + r * 0.18); ctx.scale(side, 1); ctx.rotate(-0.5);
            ctx.fillStyle = color === '#000000' ? color : '#23603a'; ctx.beginPath(); ctx.moveTo(0, 0);
            var top = [[0.2, -0.16], [0.3, -0.36], [0.46, -0.21], [0.62, -0.38], [0.74, -0.18], [0.9, -0.24], [1.1, 0]];
            top.forEach(function (pt) { ctx.lineTo(pt[0] * r, pt[1] * r); });
            top.slice(0, -1).reverse().forEach(function (pt) { ctx.lineTo(pt[0] * r, -pt[1] * r); });
            ctx.closePath(); ctx.fill();
            ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = Math.max(1, r * 0.035);
            ctx.beginPath(); ctx.moveTo(r * 0.12, 0); ctx.lineTo(r * 0.92, 0); ctx.stroke();
            ctx.restore();
          });
          [[-0.14, 0.2], [0.14, 0.2], [0, -0.02]].forEach(function (p) {
            ctx.fillStyle = color === '#000000' ? color : '#b3202a'; ctx.beginPath(); ctx.arc(x + p[0] * r, y + p[1] * r, r * 0.15, 0, Math.PI * 2); ctx.fill();
            if (color === '#000000') { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1, r * 0.05); ctx.stroke(); }
          });
        } else if (kind === 'fireworks') {
          [[0, 0, 1], [0.7, -0.55, 0.5], [-0.65, 0.5, 0.45]].forEach(function (f) {
            var fx = x + f[0] * r * 0.8, fy = y + f[1] * r * 0.8, fr = f[2] * r * 0.75;
            for (var k = 0; k < 12; k++) {
              var an = k * Math.PI / 6;
              ctx.beginPath(); ctx.moveTo(fx + Math.cos(an) * fr * 0.35, fy + Math.sin(an) * fr * 0.35); ctx.lineTo(fx + Math.cos(an) * fr * 0.85, fy + Math.sin(an) * fr * 0.85); ctx.stroke();
              ctx.beginPath(); ctx.arc(fx + Math.cos(an) * fr, fy + Math.sin(an) * fr, Math.max(1, fr * 0.06), 0, Math.PI * 2); ctx.fill();
            }
          });
        } else if (kind === 'rings') {
          ctx.lineWidth = r * 0.12;
          [-0.3, 0.3].forEach(function (dx) { ctx.beginPath(); ctx.arc(x + dx * r, y + r * 0.1, r * 0.48, 0, Math.PI * 2); ctx.stroke(); });
          npStar(ctx, x - r * 0.3, y - r * 0.55, r * 0.22, 4, 0.35, color);
        } else if (kind === 'cap') {
          ctx.beginPath(); ctx.moveTo(x, y - r * 0.5); ctx.lineTo(x + r, y - r * 0.1); ctx.lineTo(x, y + r * 0.3); ctx.lineTo(x - r, y - r * 0.1); ctx.closePath(); ctx.fill();
          ctx.fillRect(x - r * 0.45, y + r * 0.12, r * 0.9, r * 0.34);
          ctx.beginPath(); ctx.moveTo(x + r * 0.75, y); ctx.lineTo(x + r * 0.75, y + r * 0.65); ctx.stroke();
          ctx.beginPath(); ctx.arc(x + r * 0.75, y + r * 0.7, r * 0.12, 0, Math.PI * 2); ctx.fill();
        } else if (kind === 'confetti') {
          var rnd = seededRand(Math.round(x + y * 3) + 11);
          for (var j = 0; j < 22; j++) {
            var cx = x + (rnd() - 0.5) * r * 2, cy = y + (rnd() - 0.5) * r * 1.7;
            if (j % 3 === 0) { ctx.beginPath(); ctx.arc(cx, cy, r * 0.07, 0, Math.PI * 2); ctx.fill(); }
            else { ctx.save(); ctx.translate(cx, cy); ctx.rotate(rnd() * 3.14); ctx.fillRect(-r * 0.11, -r * 0.035, r * 0.22, r * 0.07); ctx.restore(); }
          }
        } else if (kind === 'stars') {
          npStar(ctx, x - r * 0.15, y + r * 0.1, r * 0.66, 5, 0.45, color);
          npStar(ctx, x + r * 0.62, y - r * 0.45, r * 0.3, 4, 0.35, color);
          npStar(ctx, x - r * 0.72, y - r * 0.55, r * 0.22, 4, 0.35, color);
        }
        ctx.restore();
      }
      function npBarcode(ctx, x, y, w, h, color, seed) {
        var rnd = seededRand(seed + 7), bx = x;
        ctx.fillStyle = color;
        while (bx < x + w - 2) {
          var bw = 2 + Math.floor(rnd() * 4);
          ctx.fillRect(bx, y, Math.min(bw, x + w - bx), h);
          bx += bw + 2 + Math.floor(rnd() * 3);
        }
      }

      // ---- Photos ----
      // Splits the photo area for n shots. Wide areas go side by side; tall ones stack.
      function npRects(n, x, y, w, h, mode, g) {
        var wide = w / h > 1.25, out = [], i;
        if (n <= 1) return [[x, y, w, h]];
        if (mode === 'row') { for (i = 0; i < n; i++) out.push([x + i * (w + g) / n, y, (w + g) / n - g, h]); return out; }
        if (mode === 'stack') {
          var big = n > 2 ? h * 0.56 : (h - g) / 2;
          if (n === 2) return [[x, y, w, big], [x, y + big + g, w, h - big - g]];
          out.push([x, y, w, big]);
          for (i = 0; i < n - 1; i++) out.push([x + i * (w + g) / (n - 1), y + big + g, (w + g) / (n - 1) - g, h - big - g]);
          return out;
        }
        if (n === 2) return wide ? npRects(2, x, y, w, h, 'row', g) : npRects(2, x, y, w, h, 'stack', g);
        if (mode === 'grid' && n === 4) {
          var cw = (w - g) / 2, ch = (h - g) / 2;
          return [[x, y, cw, ch], [x + cw + g, y, cw, ch], [x, y + ch + g, cw, ch], [x + cw + g, y + ch + g, cw, ch]];
        }
        if (wide) {
          var lw = w * 0.6;
          out.push([x, y, lw, h]);
          for (i = 0; i < n - 1; i++) out.push([x + lw + g, y + i * (h + g) / (n - 1), w - lw - g, (h + g) / (n - 1) - g]);
          return out;
        }
        var th = h * 0.62;
        out.push([x, y, w, th]);
        for (i = 0; i < n - 1; i++) out.push([x + i * (w + g) / (n - 1), y + th + g, (w + g) / (n - 1) - g, h - th - g]);
        return out;
      }
      function npClip(ctx, r, shape) {
        var x = r[0], y = r[1], w = r[2], h = r[3];
        ctx.beginPath();
        if (shape === 'arch') {
          var rad = Math.min(w / 2, h * 0.45);
          ctx.moveTo(x, y + h); ctx.lineTo(x, y + rad);
          ctx.arc(x + rad, y + rad, rad, Math.PI, Math.PI * 1.5);
          ctx.lineTo(x + w - rad, y);
          ctx.arc(x + w - rad, y + rad, rad, Math.PI * 1.5, Math.PI * 2);
          ctx.lineTo(x + w, y + h); ctx.closePath();
        } else ctx.rect(x, y, w, h);
      }
      function npPhoto(ctx, img, r, C, shape) {
        var x = r[0], y = r[1], w = r[2], h = r[3];
        ctx.save();
        npClip(ctx, r, shape); ctx.clip();
        ctx.fillStyle = '#d9d5cc'; ctx.fillRect(x, y, w, h);
        if (img) drawImageCover(ctx, img, x, y, w, h, cropFocus);
        // Press look. A look the renter or guest picked (filterKey) is left alone.
        if (C.st.tone !== 'color' && filterKey === 'none') {
          ctx.globalCompositeOperation = 'saturation'; ctx.fillStyle = '#808080'; ctx.fillRect(x, y, w, h);
          ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = C.st.tone === 'sepia' ? '#eed9ab' : '#f6f2e8'; ctx.fillRect(x, y, w, h);
          if (C.st.tone === 'sepia') { ctx.globalCompositeOperation = 'screen'; ctx.fillStyle = '#21160a'; ctx.fillRect(x, y, w, h); }
          ctx.globalCompositeOperation = 'source-over';
        }
        ctx.restore();
        ctx.save();
        ctx.strokeStyle = C.ink; ctx.lineWidth = 2; npClip(ctx, r, shape); ctx.stroke();
        ctx.restore();
      }
      function npPhotos(C, x, y, w, h, mode, gap, shape) {
        var rects = npRects(C.n, x, y, w, h, mode, gap === undefined ? 14 : gap);
        rects.forEach(function (r, i) { npPhoto(C.ctx, C.shots[i], r, C, shape); });
        return rects;
      }

      // ---- Portrait pages: 1240 x 1754 ----
      var NP_PAGES = {
        broadsheet: function (C) {
          var x = C.ctx, W = 1240, M = 54, cx = W / 2, iw = W - 2 * M;
          npText(x, 'VOL. 1 · ' + C.issue, M, 48, npFont(19, NP_FONT.sans, '600'), C.ink, 'left', 270);
          npFitLine(x, C.st.mt || 'All the moments that are fit to print', cx, 48, NP_BODY, '400', 21, 560, C.ink, 'center', true);
          npText(x, 'PRICE: ONE BIG SMILE', W - M, 48, npFont(19, NP_FONT.sans, '600'), C.ink, 'right', 270);
          npRule(x, M, 62, iw, 2, C.ink);
          npFitLine(x, C.mast, cx, 180, C.mfam, C.mweight, 134, iw - (C.st.orn ? 220 : 0), C.ink);
          if (C.st.orn) { npOrn(x, C.st.orn, M + 48, 134, 46, C.acc); npOrn(x, C.st.orn, W - M - 48, 134, 46, C.acc); }
          npRule(x, M, 207, iw, 6, C.ink); npRule(x, M, 217, iw, 1.5, C.ink);
          npText(x, C.dateLong.toUpperCase(), M, 247, npFont(19, NP_FONT.sans, '700'), C.ink, 'left');
          npText(x, 'SPECIAL KEEPSAKE EDITION', W - M, 247, npFont(19, NP_FONT.sans, '700'), C.acc, 'right');
          npRule(x, M, 262, iw, 1.5, C.ink);
          var y = npHead(x, C.headline, cx, 278, iw, NP_FONT.serif, '700', 92, 44, 2, C.ink);
          y = npHead(x, C.sub, cx, y + 4, iw - 80, NP_FONT.serif, '600', 32, 22, 2, C.ink, 'center', true);
          var top = y + 16;
          npPhotos(C, M, top, iw, 1292 - top, C.n === 4 ? 'stack' : 'hero', 14);
          if (C.cap) npFitLine(x, C.cap, M, 1323, NP_BODY, '400', 21, iw, C.ink, 'left', true);
          npFitLine(x, C.names, cx, 1398, C.nameFont, C.nameWeight, 70, iw - 40, C.acc);
          npRule(x, M, 1422, iw, 3, C.ink);
          var cw = (iw - 2 * 34) / 3;
          [0, 1, 2].forEach(function (i) {
            var px = M + i * (cw + 34);
            npColumn(x, px, 1438, cw, 250, C.st.hd[i], npStory(C, i), C, 19);
            if (i) npRule(x, px - 17, 1440, 1, 250, C.ink);
          });
          npRule(x, M, 1700, iw, 2, C.ink);
          npText(x, C.handle || 'Keep this page. You were there.', M, 1732, npFont(21, NP_BODY, '400', true), C.ink, 'left', iw - 220);
          npBarcode(x, W - M - 190, 1708, 190, 32, C.ink, C.seed);
        },
        portrait: function (C) {
          var x = C.ctx, W = 1240, M = 70, cx = W / 2, iw = W - 2 * M;
          npSpaced(x, 'A KEEPSAKE FRONT PAGE', cx, 54, npFont(20, NP_FONT.sans, '600'), C.acc, 8);
          npRule(x, M, 72, iw, 1.5, C.ink);
          npFitLine(x, C.mast.toUpperCase(), cx, 162, C.mfam, C.mweight, 92, iw, C.ink);
          npRule(x, M, 188, iw, 4, C.ink); npRule(x, M, 196, iw, 1, C.ink);
          npText(x, C.issue, M, 228, npFont(19, NP_FONT.sans, '600'), C.ink, 'left', 320);
          npText(x, C.dateLong, cx, 228, npFont(21, NP_BODY, '400', true), C.ink, 'center', 400);
          npText(x, 'ONE OF A KIND', W - M, 228, npFont(19, NP_FONT.sans, '600'), C.ink, 'right', 320);
          npRule(x, M, 244, iw, 1.5, C.ink);
          npPhotos(C, M, 264, iw, 1030, 'hero', 16);
          npFitLine(x, C.names, cx, 1394, C.nameFont, C.nameWeight, 92, iw - 60, C.ink);
          if (C.st.orn) { npOrn(x, C.st.orn, M + 14, 1372, 30, C.acc); npOrn(x, C.st.orn, W - M - 14, 1372, 30, C.acc); }
          npFitLine(x, C.headline, cx, 1452, NP_FONT.caps, '700', 34, iw, C.acc);
          npRule(x, M, 1478, iw, 1.5, C.ink);
          if (C.sub) npFitLine(x, C.sub, cx, 1510, NP_BODY, '400', 24, iw, C.ink, 'center', true);
          var cw = 410;
          npColumn(x, M, 1500, cw, 200, C.st.hd[0], npStory(C, 0), C, 19);
          npColumn(x, W - M - cw, 1500, cw, 200, C.st.hd[1], npStory(C, 1), C, 19);
          npBarcode(x, cx - 90, 1570, 180, 74, C.ink, C.seed);
          npText(x, C.issue, cx, 1672, npFont(17, NP_FONT.sans, '600'), C.ink, 'center', 250);
          npRule(x, M, 1710, iw, 1.5, C.ink);
          npText(x, C.handle || 'Made with love at the photo booth', cx, 1737, npFont(19, NP_BODY, '400', true), C.ink);
        },
        tabloid: function (C) {
          var x = C.ctx, W = 1240, H = 1754, M = 40, cx = W / 2, iw = W - 2 * M;
          x.fillStyle = C.acc; x.fillRect(0, 0, W, 236);
          npFitLine(x, C.mast.toUpperCase(), M, 196, C.mfam, C.mweight, 210, iw - 240, '#ffffff', 'left');
          x.fillStyle = C.paper; x.beginPath(); x.arc(W - M - 90, 118, 88, 0, Math.PI * 2); x.fill();
          npText(x, 'ONLY', W - M - 90, 88, npFont(28, NP_FONT.cond), C.ink, 'center', 126);
          npText(x, '1 SMILE', W - M - 90, 140, npFont(56, NP_FONT.cond), C.acc, 'center', 160);
          npText(x, 'DAILY FUN', W - M - 90, 174, npFont(24, NP_FONT.cond), C.ink, 'center', 126);
          x.fillStyle = '#111111'; x.fillRect(0, 236, W, 50);
          npText(x, C.dateLong.toUpperCase(), M, 270, npFont(28, NP_FONT.cond), '#ffffff', 'left');
          npText(x, C.issue, W - M, 270, npFont(28, NP_FONT.cond), '#ffffff', 'right');
          var y = npHead(x, C.headline, cx, 302, iw, NP_FONT.cond, '400', 190, 80, 2, C.ink);
          var top = y + 10;
          npPhotos(C, M, top, iw, 1462 - top, 'hero', 14);
          if (C.st.burst) {
            npStar(x, W - 124, top + 96, 92, 14, 0.76, C.acc);
            npFitLine(x, C.st.burst, W - 124, top + 112, NP_FONT.cond, '400', 48, 118, '#ffffff');
          }
          x.fillStyle = '#111111'; x.fillRect(M, 1430, iw, 124);
          npFitLine(x, C.names, cx, 1516, C.nameFont, C.nameWeight, 80, iw - 50, '#ffffff');
          if (C.sub) npFitLine(x, C.sub, cx, 1596, NP_BODY, '400', 30, iw, C.ink, 'center', true);
          var cw = iw / 3;
          [0, 1, 2].forEach(function (i) {
            var px = M + i * cw;
            npFitLine(x, (C.st.hd[i] || 'More').toUpperCase() + '  ▸ PAGE ' + (i * 3 + 2), px + cw / 2, 1662, NP_FONT.cond, '400', 38, cw - 24, C.acc);
            if (i) npRule(x, px, 1626, 2, 48, C.ink);
          });
          x.fillStyle = C.acc; x.fillRect(0, 1692, W, H - 1692);
          npFitLine(x, C.handle || '★ LATEST ★ EVERYONE IS SMILING ★ READ ALL ABOUT IT ★', cx, 1736, NP_FONT.cond, '400', 36, iw, '#ffffff');
        },
        sidebar: function (C) {
          var x = C.ctx, W = 1240, M = 54, cx = W / 2, iw = W - 2 * M;
          npFitLine(x, C.mast, cx, 136, C.mfam, C.mweight, 126, iw, C.ink);
          npRule(x, M, 166, iw, 5, C.ink); npRule(x, M, 175, iw, 1.5, C.ink);
          npText(x, C.dateLong, M, 205, npFont(20, NP_BODY, '400', true), C.ink, 'left');
          npText(x, C.issue + ' · KEEPSAKE EDITION', W - M, 205, npFont(18, NP_FONT.sans, '700'), C.acc, 'right');
          npRule(x, M, 220, iw, 1.5, C.ink);
          var y = npHead(x, C.headline, cx, 236, iw, NP_FONT.serif, '700', 86, 40, 2, C.ink);
          y = npHead(x, C.sub, cx, y + 2, iw - 60, NP_FONT.serif, '600', 30, 22, 2, C.ink, 'center', true);
          var top = y + 16, lw = 776, bottom = 1330;
          npPhotos(C, M, top, lw, bottom - top, 'stack', 12);
          var sx = M + lw + 30, sw = W - M - sx, each = (bottom - top - 24) / 3;
          npRule(x, sx - 16, top, 1.5, bottom - top, C.ink);
          [0, 1].forEach(function (i) {
            var py = top + i * each;
            npColumn(x, sx, py, sw, each - 22, C.st.hd[i], npStory(C, i), C, 19);
            npRule(x, sx, py + each - 12, sw, 1.5, C.ink);
          });
          var by = top + 2 * each + 8, bh = bottom - by;
          x.strokeStyle = C.ink; x.lineWidth = 3; x.strokeRect(sx, by, sw, bh);
          npFitLine(x, (C.st.hd[2] || 'Forecast').toUpperCase(), sx + sw / 2, by + 40, NP_FONT.serif, '700', 24, sw - 20, C.acc);
          if (C.st.orn) npOrn(x, C.st.orn, sx + sw / 2, by + bh * 0.48, Math.min(56, bh * 0.2), C.acc);
          npFitLine(x, 'Smiles all night', sx + sw / 2, by + bh - 50, NP_BODY, '400', 25, sw - 20, C.ink, 'center', true);
          npFitLine(x, 'HIGH 100% FUN', sx + sw / 2, by + bh - 18, NP_FONT.sans, '800', 18, sw - 20, C.ink);
          if (C.cap) npFitLine(x, C.cap, M, 1362, NP_BODY, '400', 21, iw, C.ink, 'left', true);
          npFitLine(x, C.names, cx, 1440, C.nameFont, C.nameWeight, 72, iw - 40, C.acc);
          npRule(x, M, 1466, iw, 3, C.ink);
          var ads = C.st.ads || [['WANTED', 'More dancing'], ['LOST', 'One shoe, after the party'], ['FOUND', 'Very good company'], ['FREE', 'Hugs all night']];
          var aw = (iw - 3 * 18) / 4;
          ads.slice(0, 4).forEach(function (a, i) {
            var px = M + i * (aw + 18);
            x.strokeStyle = C.ink; x.lineWidth = 2; x.strokeRect(px, 1486, aw, 188);
            npFitLine(x, a[0], px + aw / 2, 1532, NP_FONT.serif, '700', 34, aw - 24, C.acc);
            npRule(x, px + 30, 1546, aw - 60, 1.5, C.ink);
            npHead(x, a[1], px + aw / 2, 1564, aw - 30, NP_BODY, '400', 25, 18, 3, C.ink);
          });
          npRule(x, M, 1696, iw, 2, C.ink);
          npText(x, C.handle || 'Classified: tonight was a good night.', M, 1730, npFont(20, NP_BODY, '400', true), C.ink, 'left', iw - 220);
          npBarcode(x, W - M - 190, 1704, 190, 32, C.ink, C.seed);
        },
        extra: function (C) {
          var x = C.ctx, W = 1240, H = 1754, M = 76, cx = W / 2, iw = W - 2 * M;
          x.strokeStyle = C.ink; x.lineWidth = 6; x.strokeRect(24, 24, W - 48, H - 48);
          x.lineWidth = 2; x.strokeRect(40, 40, W - 80, H - 80);
          [[40, 40], [W - 40, 40], [40, H - 40], [W - 40, H - 40]].forEach(function (p) { npStar(x, p[0], p[1], 26, 4, 0.35, C.acc); });
          npFitLine(x, 'EXTRA! EXTRA!', cx, 178, NP_FONT.heavy, '400', 146, iw, C.acc);
          npRule(x, M, 208, iw, 3, C.ink);
          npFitLine(x, C.mast, cx, 278, C.mfam, C.mweight, 72, iw - 180, C.ink);
          if (C.st.orn) { npOrn(x, C.st.orn, M + 40, 256, 34, C.acc); npOrn(x, C.st.orn, W - M - 40, 256, 34, C.acc); }
          npRule(x, M, 304, iw, 1.5, C.ink);
          npSpaced(x, C.dateLong.toUpperCase() + '  ·  ' + C.issue, cx, 336, npFont(20, NP_FONT.sans, '700'), C.ink, 2);
          npRule(x, M, 354, iw, 1.5, C.ink);
          var y = npHead(x, C.headline, cx, 370, iw, NP_FONT.cond, '400', 118, 60, 2, C.ink);
          y = npHead(x, C.sub, cx, y, iw - 80, NP_FONT.serif, '600', 30, 22, 2, C.ink, 'center', true);
          var top = y + 20;
          npPhotos(C, M + 12, top, iw - 24, 1296 - top, C.n <= 2 ? 'row' : 'grid', 20, C.n <= 2 ? 'arch' : null);
          if (C.cap) npFitLine(x, C.cap, cx, 1330, NP_BODY, '400', 22, iw, C.ink, 'center', true);
          npFitLine(x, C.names, cx, 1410, C.nameFont, C.nameWeight, 76, iw - 30, C.acc);
          npRule(x, M, 1432, iw, 3, C.ink);
          var cw = (iw - 40) / 2;
          npColumn(x, M, 1446, cw, 214, C.st.hd[0], npStory(C, 0), C, 19);
          npColumn(x, M + cw + 40, 1446, cw, 214, C.st.hd[1], npStory(C, 1), C, 19);
          npRule(x, cx, 1450, 1, 205, C.ink);
          npRule(x, M, 1668, iw, 1.5, C.ink);
          npFitLine(x, C.handle || 'Read all about it!', cx, 1700, NP_BODY, '400', 24, iw, C.ink, 'center', true);
        },
        weekend: function (C) {
          var x = C.ctx, W = 1240, M = 64, iw = W - 2 * M;
          npSpaced(x, 'THE WEEKEND EDITION', M + 140, 70, npFont(18, NP_FONT.sans, '700'), C.acc, 4);
          npFitLine(x, C.mast, M, 196, C.mfam, C.mweight, 140, iw - 300, C.ink, 'left', C.st.mf === 'serif');
          npText(x, C.issue, W - M, 140, npFont(22, NP_FONT.sans, '700'), C.ink, 'right', 280);
          npText(x, C.dateShort, W - M, 172, npFont(22, NP_FONT.sans, '400'), C.ink, 'right', 280);
          if (C.st.orn) npOrn(x, C.st.orn, W - M - 40, 80, 36, C.acc);
          npRule(x, M, 224, iw, 1.5, C.ink);
          var y = npHead(x, C.headline, M, 248, iw, NP_FONT.serif, '600', 66, 36, 2, C.ink, 'left', true);
          var top = y + 22;
          npPhotos(C, M, top, iw, 1420 - top, 'hero', 16);
          npRule(x, M, 1446, 110, 8, C.acc);
          npHead(x, C.names, M, 1470, 640, C.nameFont, C.nameWeight, 68, 36, 2, C.ink, 'left');
          npColumn(x, W - M - 400, 1446, 400, 190, '', npStory(C, 0), C, 20);
          npRule(x, M, 1658, iw, 1.5, C.ink);
          var idx = 'INSIDE   ' + [0, 1, 2].map(function (i) { return 'p.' + (i * 3 + 2) + '  ' + (C.st.hd[i] || 'More'); }).join('     ');
          npFitLine(x, idx, M, 1694, NP_FONT.sans, '600', 22, iw, C.ink, 'left');
          npFitLine(x, C.handle || 'A page to keep', M, 1728, NP_BODY, '400', 20, 700, C.acc, 'left', true);
          npBarcode(x, W - M - 170, 1706, 170, 26, C.ink, C.seed);
        },
        mosaic: function (C) {
          var x = C.ctx, W = 1240, M = 56, cx = W / 2, iw = W - 2 * M;
          npFitLine(x, C.mast.toUpperCase(), cx, 128, C.mfam, C.mweight, 96, iw, C.ink);
          npRule(x, M, 154, iw, 5, C.ink); npRule(x, M, 163, iw, 1.5, C.ink);
          npText(x, C.dateLong, M, 194, npFont(20, NP_BODY, '400', true), C.ink, 'left');
          npText(x, C.issue, W - M, 194, npFont(19, NP_FONT.sans, '700'), C.ink, 'right');
          npRule(x, M, 210, iw, 1.5, C.ink);
          npSpaced(x, '— IN PICTURES —', cx, 250, npFont(22, NP_FONT.sans, '800'), C.acc, 6);
          var y = npHead(x, C.headline, cx, 266, iw, NP_FONT.serif, '700', 78, 40, 1, C.ink);
          y = npHead(x, C.sub, cx, y, iw - 60, NP_FONT.serif, '600', 28, 20, 1, C.ink, 'center', true);
          var top = y + 20, bottom = 1470;
          var rects = npRects(C.n, M, top, iw, bottom - top, C.n === 4 ? 'grid' : 'stack', 18);
          rects.forEach(function (r, i) {
            npPhoto(x, C.shots[i], [r[0], r[1], r[2], r[3] - 40], C);
            npFitLine(x, (C.st.hd[i] || 'The Moment') + '.', r[0], r[1] + r[3] - 10, NP_BODY, '400', 22, r[2], C.ink, 'left', true);
          });
          npRule(x, M, 1488, iw, 3, C.ink);
          npFitLine(x, C.names, cx, 1568, C.nameFont, C.nameWeight, 74, iw - 180, C.acc);
          if (C.st.orn) { npOrn(x, C.st.orn, M + 36, 1544, 34, C.acc); npOrn(x, C.st.orn, W - M - 36, 1544, 34, C.acc); }
          npRule(x, M, 1592, iw, 1.5, C.ink);
          var cw = (iw - 68) / 3;
          [0, 1, 2].forEach(function (i) {
            npColumn(x, M + i * (cw + 34), 1604, cw, 92, '', npStory(C, i), C, 18);
          });
          npRule(x, M, 1706, iw, 1.5, C.ink);
          npText(x, C.handle || 'Photographs taken on the night.', cx, 1734, npFont(19, NP_BODY, '400', true), C.ink);
        },
        ledger: function (C) {
          var x = C.ctx, W = 1240, M = 54, cx = W / 2, iw = W - 2 * M;
          npFitLine(x, C.mast.toUpperCase(), cx, 122, C.mfam, C.mweight, 90, iw, C.ink);
          npRule(x, M, 146, iw, 2, C.ink);
          x.fillStyle = C.ink; x.fillRect(M, 158, iw, 46);
          npFitLine(x, (C.st.tick || []).join('     '), cx, 189, NP_FONT.sans, '700', 21, iw - 30, C.paper);
          npText(x, C.dateLong, M, 236, npFont(20, NP_BODY, '400', true), C.ink, 'left');
          npText(x, C.issue + ' · MARKETS CLOSE HAPPY', W - M, 236, npFont(18, NP_FONT.sans, '700'), C.ink, 'right');
          npRule(x, M, 250, iw, 1.5, C.ink);
          var y = npHead(x, C.headline, cx, 264, iw, NP_FONT.serif, '700', 78, 40, 2, C.ink);
          y = npHead(x, C.sub, cx, y, iw - 80, NP_FONT.serif, '600', 30, 22, 1, C.ink, 'center', true);
          var top = y + 18, bottom = 1226, lw = 786;
          npPhotos(C, M, top, lw, bottom - top, 'stack', 12);
          var sx = M + lw + 28, sw = W - M - sx;
          x.fillStyle = C.ink; x.fillRect(sx, top, sw, 48);
          npFitLine(x, "TODAY'S INDEX", sx + sw / 2, top + 33, NP_FONT.sans, '800', 22, sw - 16, C.paper);
          var rows = C.st.idx || [], rh = 64;
          rows.forEach(function (r, i) {
            var ry = top + 48 + i * rh;
            npText(x, r[0], sx + 4, ry + 42, npFont(25, NP_BODY), C.ink, 'left', sw * 0.62);
            npText(x, (r[1].charAt(0) === '-' ? '▼ ' : '▲ ') + r[1].slice(1), sx + sw - 4, ry + 42, npFont(24, NP_FONT.sans, '800'), r[1].charAt(0) === '-' ? '#a8323a' : C.acc, 'right', sw * 0.32);
            npRule(x, sx, ry + rh - 2, sw, 1, C.ink);
          });
          var cy = top + 48 + rows.length * rh + 20;
          npColumn(x, sx, cy, sw, bottom - cy, C.st.hd[0], npStory(C, 0), C, 19);
          var gy = 1256, gh = 196;
          x.strokeStyle = C.ink; x.lineWidth = 2; x.strokeRect(M, gy, iw, gh);
          npText(x, (C.st.chart || 'HAPPINESS INDEX'), M + 16, gy + 34, npFont(22, NP_FONT.sans, '800'), C.ink, 'left', iw - 160);
          for (var gl = 1; gl < 4; gl++) npRule(x, M + 16, gy + 44 + gl * 36, iw - 32, 1, 'rgba(0,0,0,0.18)');
          var pts = [0.06, 0.16, 0.12, 0.3, 0.26, 0.45, 0.4, 0.58, 0.55, 0.74, 0.7, 0.96];
          x.strokeStyle = C.acc; x.lineWidth = 7; x.lineJoin = 'round'; x.beginPath();
          pts.forEach(function (p, i) {
            var px = M + 24 + i * (iw - 48) / (pts.length - 1), py = gy + gh - 16 - p * (gh - 66);
            if (i) x.lineTo(px, py); else x.moveTo(px, py);
          });
          x.stroke();
          if (C.st.orn) npOrn(x, C.st.orn, W - M - 60, gy + 46, 32, C.acc);
          npFitLine(x, C.names, cx, 1530, C.nameFont, C.nameWeight, 70, iw - 40, C.ink);
          npRule(x, M, 1550, iw, 3, C.ink);
          var cw = (iw - 36) / 2;
          npColumn(x, M, 1562, cw, 130, '', npStory(C, 1), C, 19);
          npColumn(x, M + cw + 36, 1562, cw, 130, '', npStory(C, 2), C, 19);
          npRule(x, M, 1702, iw, 1.5, C.ink);
          npText(x, C.handle || 'Past happiness is a guide to future happiness.', M, 1732, npFont(19, NP_BODY, '400', true), C.ink, 'left', iw - 210);
          npBarcode(x, W - M - 180, 1710, 180, 28, C.ink, C.seed);
        },
        banner: function (C) {
          var x = C.ctx, W = 1240, M = 54, cx = W / 2, iw = W - 2 * M;
          var dark = C.st.dark || '#151515';
          x.fillStyle = dark; x.fillRect(0, 0, W, 398);
          var rnd = seededRand(C.seed + 31);
          for (var i = 0; i < 70; i++) { var px = rnd() * W, py = rnd() * 390, pr = 2 + rnd() * 3; x.fillStyle = 'rgba(255,255,255,0.45)'; x.beginPath(); x.arc(px, py, pr * 0.6, 0, Math.PI * 2); x.fill(); }
          npFitLine(x, C.mast, cx, 148, C.mfam, C.mweight, 112, iw - 240, '#ffffff');
          if (C.st.orn) { npOrn(x, C.st.orn, M + 56, 106, 58, C.acc); npOrn(x, C.st.orn, W - M - 56, 106, 58, C.acc); }
          npRule(x, M, 176, iw, 2, C.acc);
          npSpaced(x, C.dateLong.toUpperCase() + '  ·  ' + C.issue, cx, 208, npFont(19, NP_FONT.sans, '700'), '#ffffff', 2);
          npRule(x, M, 224, iw, 2, C.acc);
          npFitLine(x, C.headline, cx, 330, NP_FONT.cond, '400', 118, iw, C.acc);
          if (C.sub) npFitLine(x, C.sub, cx, 374, NP_BODY, '400', 27, iw, '#ffffff', 'center', true);
          npPhotos(C, M, 422, iw, 896, 'hero', 14);
          npFitLine(x, C.names, cx, 1400, C.nameFont, C.nameWeight, 76, iw - 40, C.ink);
          npRule(x, M, 1426, iw, 3, C.ink);
          var cw = (iw - 2 * 34) / 3;
          [0, 1, 2].forEach(function (k) {
            var cxp = M + k * (cw + 34);
            npColumn(x, cxp, 1442, cw, 246, C.st.hd[k], npStory(C, k), C, 19);
            if (k) npRule(x, cxp - 17, 1444, 1, 242, C.ink);
          });
          x.fillStyle = dark; x.fillRect(0, 1700, W, 54);
          npFitLine(x, C.handle || 'HERE IS TO THE MOMENTS WE KEEP', cx, 1736, NP_FONT.sans, '800', 23, iw, C.acc);
        },
        scrapbook: function (C) {
          var x = C.ctx, W = 1240, M = 62, cx = W / 2, iw = W - 2 * M;
          npFitLine(x, C.mast, cx, 156, C.mfam, C.mweight, 112, iw - 220, C.acc);
          if (C.st.orn) { npOrn(x, C.st.orn, M + 46, 112, 54, C.acc); npOrn(x, C.st.orn, W - M - 46, 112, 54, C.acc); }
          for (var d = M; d < W - M; d += 30) npRule(x, d, 190, 17, 3, C.ink);
          npText(x, C.dateLong + '  ·  ' + C.issue, cx, 232, npFont(34, NP_FONT.hand, '700'), C.ink);
          var y = npHead(x, C.headline, cx, 252, iw, NP_FONT.serif, '600', 66, 36, 2, C.ink, 'center', true);
          y = npHead(x, C.sub, cx, y + 2, iw - 80, NP_FONT.hand, '700', 40, 26, 1, C.acc);
          var top = y + 30, bottom = 1380;
          var rects = npRects(C.n, M + 8, top, iw - 16, bottom - top, C.n === 4 ? 'grid' : 'hero', 30);
          rects.forEach(function (r, i) {
            x.save(); x.shadowColor = 'rgba(0,0,0,0.22)'; x.shadowBlur = 16; x.shadowOffsetY = 6;
            x.fillStyle = '#ffffff'; x.fillRect(r[0], r[1], r[2], r[3]); x.restore();
            npPhoto(x, C.shots[i], [r[0] + 16, r[1] + 16, r[2] - 32, r[3] - 32], C);
            [[r[0] + 26, r[1] + 8, -0.7], [r[0] + r[2] - 26, r[1] + 8, 0.7]].forEach(function (t) {
              x.save(); x.translate(t[0], t[1]); x.rotate(t[2]); x.globalAlpha = 0.55; x.fillStyle = C.acc; x.fillRect(-52, -16, 104, 32); x.restore();
            });
          });
          npFitLine(x, C.names, cx, 1474, C.nameFont, C.nameWeight, 86, iw - 40, C.ink);
          var nw = (iw - 36) / 2;
          [0, 1].forEach(function (i) {
            var px = M + i * (nw + 36);
            x.save(); x.shadowColor = 'rgba(0,0,0,0.16)'; x.shadowBlur = 12; x.shadowOffsetY = 4;
            x.fillStyle = i ? '#fff7c9' : '#ffffff'; x.fillRect(px, 1522, nw, 178); x.restore();
            npFitLine(x, C.st.hd[i] || 'Today', px + nw / 2, 1570, NP_FONT.hand, '700', 46, nw - 40, C.acc);
            npHead(x, npStory(C, i, true), px + nw / 2, 1586, nw - 44, NP_FONT.hand, '700', 34, 24, 3, C.ink);
          });
          npFitLine(x, C.handle || 'cut out and keep', cx, 1736, NP_FONT.hand, '700', 32, iw, C.ink);
        }
      };

      // ---- Sideways pages: 1800 x 1200 (6 x 4) ----
      var NP_WIDE = {
        'land-broadsheet': function (C) {
          var x = C.ctx, W = 1800, M = 50, cx = W / 2, iw = W - 2 * M;
          npText(x, C.issue + ' · KEEPSAKE EDITION', M, 44, npFont(18, NP_FONT.sans, '700'), C.ink, 'left');
          npText(x, C.dateLong, W - M, 44, npFont(20, NP_BODY, '400', true), C.ink, 'right');
          npRule(x, M, 56, iw, 2, C.ink);
          npFitLine(x, C.mast, cx, 156, C.mfam, C.mweight, 116, iw - 340, C.ink);
          if (C.st.orn) { npOrn(x, C.st.orn, M + 76, 118, 46, C.acc); npOrn(x, C.st.orn, W - M - 76, 118, 46, C.acc); }
          npRule(x, M, 178, iw, 5, C.ink); npRule(x, M, 187, iw, 1.5, C.ink);
          npPhotos(C, M, 202, iw, 710, 'row', 16);
          npHead(x, C.headline, M, 924, 1030, NP_FONT.serif, '700', 62, 36, 1, C.ink, 'left');
          if (C.sub) npFitLine(x, C.sub, M, 1028, NP_FONT.serif, '600', 28, 1030, C.ink, 'left', true);
          npFitLine(x, C.names, W - M, 990, C.nameFont, C.nameWeight, 66, 620, C.acc, 'right');
          npRule(x, M, 1046, iw, 2.5, C.ink);
          var cw = (iw - 3 * 34) / 4;
          [0, 1, 2, 3].forEach(function (i) {
            var px = M + i * (cw + 34);
            npColumn(x, px, 1056, cw, 108, C.st.hd[i], npStory(C, i), C, 17);
            if (i) npRule(x, px - 17, 1058, 1, 104, C.ink);
          });
          if (C.handle) npText(x, C.handle, cx, 1188, npFont(18, NP_BODY, '400', true), C.ink);
        },
        'land-column': function (C) {
          var x = C.ctx, W = 1800, H = 1200, M = 46, cw = 520, mid = M + cw / 2;
          var y = npHead(x, C.mast, mid, 40, cw, C.mfam, C.mweight, 100, 54, 2, C.ink);
          npRule(x, M, y + 14, cw, 5, C.ink); npRule(x, M, y + 23, cw, 1.5, C.ink);
          npFitLine(x, C.dateLong + '  ·  ' + C.issue, mid, y + 54, NP_BODY, '400', 21, cw, C.ink, 'center', true);
          npRule(x, M, y + 70, cw, 1.5, C.ink);
          if (C.st.orn) npOrn(x, C.st.orn, mid, y + 122, 34, C.acc);
          var top = y + (C.st.orn ? 172 : 92);
          if (968 - top > 70) npColumn(x, M, top, cw, 968 - top, C.st.hd[0], npStory(C, 0, false, 2), C, 21);
          npRule(x, M, 990, cw, 3, C.ink);
          npHead(x, C.names, mid, 1006, cw, C.nameFont, C.nameWeight, 58, 30, 2, C.ink);
          npFitLine(x, C.handle || 'Keep this page. You were there.', mid, H - 28, NP_BODY, '400', 19, cw, C.ink, 'center', true);
          var px = M + cw + 36, pw = W - M - px;
          npRule(x, px - 18, 46, 2, H - 92, C.ink);
          npPhotos(C, px, 46, pw, 884, 'row', 16);
          npRule(x, px, 952, pw, 5, C.ink); npRule(x, px, 961, pw, 1.5, C.ink);
          var by = npHead(x, C.headline, px + pw / 2, 980, pw, NP_FONT.serif, '700', 78, 40, 2, C.acc);
          if (C.sub && by < 1110) npFitLine(x, C.sub, px + pw / 2, by + 34, NP_FONT.serif, '600', 30, pw, C.ink, 'center', true);
        },
        'land-tabloid': function (C) {
          var x = C.ctx, W = 1800, H = 1200, M = 40, cx = W / 2, iw = W - 2 * M;
          x.fillStyle = C.acc; x.fillRect(0, 0, W, 186);
          npFitLine(x, C.mast.toUpperCase(), M, 158, C.mfam, C.mweight, 172, 1180, '#ffffff', 'left');
          npText(x, C.dateLong.toUpperCase(), W - M, 90, npFont(34, NP_FONT.cond), '#ffffff', 'right', 500);
          npText(x, C.issue + '  ·  ONE SMILE', W - M, 140, npFont(34, NP_FONT.cond), '#ffffff', 'right', 500);
          npPhotos(C, M, 208, iw, 740, 'row', 14);
          if (C.st.orn) { npOrn(x, C.st.orn, M + 56, 262, 48, '#ffffff'); npOrn(x, C.st.orn, W - M - 56, 262, 48, '#ffffff'); }
          x.fillStyle = '#111111'; x.fillRect(cx - 460, 896, 920, 100);
          npFitLine(x, C.names, cx, 968, C.nameFont, C.nameWeight, 66, 870, '#ffffff');
          npFitLine(x, C.headline, cx, 1112, NP_FONT.cond, '400', 128, iw, C.ink);
          x.fillStyle = C.acc; x.fillRect(0, 1140, W, H - 1140);
          npFitLine(x, C.handle || '★ LATEST ★ EVERYONE IS SMILING ★ READ ALL ABOUT IT ★', cx, 1182, NP_FONT.cond, '400', 34, iw, '#ffffff');
        }
      };
      var NP_ALT = { 'land-broadsheet': 'broadsheet', 'land-column': 'sidebar', 'land-tabloid': 'tabloid' };
      var NP_TO_WIDE = { tabloid: 'land-tabloid', banner: 'land-tabloid', sidebar: 'land-column', ledger: 'land-column', weekend: 'land-column' };

      function npDates() {
        var d = null;
        if (currentDateLabel() && dateInput && dateInput.value) d = new Date(dateInput.value + 'T12:00:00');
        if (!d || isNaN(d.getTime())) d = receiptTime(sessionNumber || 0);
        var long, short;
        try {
          long = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
          short = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        } catch (e) { long = short = d.toDateString(); }
        return { long: long, short: short };
      }
      function composeNewspaper(layoutKey, targetCanvas, shots) {
        var def = layoutDef(layoutKey), wide = !!def.wide;
        var st = NP_STYLES[npStyleId()] || npDefaultStyle();
        var themed = !!npStyleId();
        var sc = offlineOutputScale(targetCanvas, 'news');
        var W = wide ? 1800 : 1240, H = wide ? 1200 : 1754;
        targetCanvas.width = rtLog ? 1 : Math.round(W * sc); targetCanvas.height = rtLog ? 1 : Math.round(H * sc);
        var ctx = targetCanvas.getContext('2d');
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        // Paper and ink: the design's own, unless the renter picked others that are still readable.
        var paper = st.paper, ink = st.ink;
        if (themed) {
          if (typeof backdropColor === 'string' && backdropColor && lumOf(backdropColor) > 0.6) paper = backdropColor;
          if (typeof textColor === 'string' && textColor && lumOf(textColor) < 0.35) ink = textColor;
        }
        var dates = npDates();
        var note = (typeof receiptCustomNote === 'string' ? receiptCustomNote : '').trim();
        var isHandle = /^[@#]/.test(note);
        var typed = (labelInput.value || '').trim();
        var num = sessionNumber || 1;       // the seed; the printed number can start again (printedNo)
        var C = {
          ctx: ctx, shots: shots || [], n: Math.max(1, def.shots), st: st,
          paper: paper, ink: ink, acc: st.acc === st.ink ? ink : st.acc,
          mast: note && !isHandle ? note : st.n, handle: isHandle ? note : '',
          mfam: NP_FONT[st.mf] || NP_FONT.black, mweight: NP_WEIGHT[st.mf] || '400',
          headline: (kickerText || '').trim() || st.h, sub: st.s || '', cap: st.cap || '',
          names: typed || st.nm, nameFont: currentFont && themed ? currentFont : NP_FONT.serif,
          dateLong: dates.long, dateShort: dates.short,
          issue: 'No. ' + String(rtLog || (typeof setupPreviewCanvas !== 'undefined' && targetCanvas === setupPreviewCanvas) ? rtNextNo() : printedNo(num)).padStart(4, '0'), seed: num + (st.n.length % 7)
        };
        // Texts the renter typed are printed as typed; everything else on the page is looked up (and can be changed).
        npOwn = Object.create(null); npW = W; npH = H;
        [typed, note, C.names, (kickerText || '').trim()].forEach(npMine);
        var no4 = C.issue.slice(4);
        rtStart(npStyleId() || 'np-plain', { no: '#' + no4, num: no4, date: dates.long, dateshort: dates.short, time: receiptTime(sessionNumber || 0).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toUpperCase(), line: (kickerText || '').trim(), note: note, name: C.names });
        C.nameWeight = /Great Vibes|Alex Brush|Parisienne|Sacramento|Allura|Pacifico|Satisfy|Bebas|Abril/.test(C.nameFont) ? '400' : '700';
        ctx.save();
        if (sc !== 1) ctx.scale(sc, sc);
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H);
        // A little age in the paper: shaded edges and, on old-time pages, specks.
        var vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.72);
        vg.addColorStop(0, 'rgba(120,90,40,0)'); vg.addColorStop(1, st.tone === 'sepia' ? 'rgba(120,80,30,0.26)' : 'rgba(120,100,70,0.08)');
        ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
        if (st.tone === 'sepia') {
          var rnd = seededRand(77);
          ctx.fillStyle = 'rgba(90,60,25,0.16)';
          for (var i = 0; i < 900; i++) ctx.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 2.5, 1 + rnd() * 2);
        }
        var page = wide
          ? (NP_WIDE[st.c] || NP_WIDE[NP_TO_WIDE[st.c] || 'land-broadsheet'])
          : (NP_PAGES[st.c] || NP_PAGES[NP_ALT[st.c] || 'broadsheet']);
        page(C);
        ctx.restore();
        if (rtLog) return targetCanvas;
        if (!targetCanvas._skipDecor) {
          if (typeof pbCaptureDecorBase === 'function') pbCaptureDecorBase(targetCanvas, layoutKey, shots, '', false);
          if (typeof drawDecorLayer === 'function') drawDecorLayer(ctx, targetCanvas.width, targetCanvas.height);
        }
        return targetCanvas;
      }
      Object.keys(NP_STYLES).forEach(function (k) { if (ART_KEYS.indexOf(k) < 0) ART_KEYS.push(k); });
