// ---- Virtual Host Voice Countdown Engine (dslrBooth-style lively dialogue) ----
// Provides shot-aware and timer-aware dialogue ("Another one ready to smile in... 3, 2, 1!"),
// lively prosody (rate & rising pitch), smart local-first voice ranking, anti-repeat variety,
// and real-TTS-calibrated duration fitting so lines NEVER get cut off mid-word before "Three!"
// or between shots.
// Pasted into the booth script via /*@include sound/voice-host.js*/ — top-level `var` and `function` only.

var VOICE_HOST_LEAD_MS = 150;   // speech starts slightly ahead of the visual tick so the word lands on the number
// Set by sound/voice-clips.js: (text) -> the real length in ms of the recording of that line, 0 = the recordings are not in use,
// -1 = recordings are in use but this line has none (so it is never picked: the host keeps one voice for the whole countdown).
var VOICE_HOST_MEASURE = null;
function voiceHostMeasure(text) {
  if (typeof VOICE_HOST_MEASURE !== 'function') return 0;
  try { return Number(VOICE_HOST_MEASURE(text)) || 0; } catch (e) { return 0; }
}
var _vhRecent = {};             // anti-repeat ring per dialogue bucket
var _vhPreviewSeqIdx = 0;       // cycles through realistic Shot 1 / Shot 2 / Final previews on repeated test taps

var VOICE_HOST_NUMS = {
  en: ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen'],
  fil: ['', 'Isa', 'Dalawa', 'Tatlo', 'Apat', 'Lima', 'Anim', 'Pito', 'Walo', 'Siyam', 'Sampu', 'Labing-isa', 'Labindalawa', 'Labintatlo', 'Labing-apat', 'Labinlima']
};

var VOICE_HOST_LINES = {
  en: {
    classic: {
      ready: ['Get ready!'],
      next: ['Next one!'],
      smile: ['Smile!'],
      sample: ['Get ready!']
    },
    lively: {
      // Standalone Setup preview greeting (complete sentence, never ends abruptly on "in")
      sample: [
        'Here we go, get ready to smile!',
        'Another one, get ready to smile!',
        'Looking great, strike your best pose!'
      ],
      // Ultra-short (<= 770ms incl. onset): fits 4.0s countdown (850ms before "Three!") with zero clipping
      snap: {
        solo: ['Ready!', 'Pose!', 'Smile!'],
        first: ['Ready!', 'Go!', 'Pose!'],
        middle: ['Next!', 'Pose!', 'Smile!'],
        penultimate: ['Next!', 'Pose!', 'Smile!'],
        last: ['Last!', 'Final!', 'Pose!'],
        retake: ['Again!', 'Ready!', 'Pose!']
      },
      // Quick lead-in (<= 1280ms incl. onset): fits 4.5s countdown (1350ms before "Three!") — zero internal pauses
      quick: {
        solo: ['Big smile in', 'Ready to smile in', 'Strike a pose in'],
        first: ['Here we go in', 'Ready to smile in', 'Photo one in'],
        middle: ['Another one in', 'Next pose in', 'Switch it up in'],
        halfway: ['Halfway pose in', 'Another one in'],
        penultimate: ['Two more in', 'Almost done in'],
        last: ['Last shot in', 'Last one in', 'Best pose in'],
        retake: ['Take two in', 'Try again in']
      },
      // Medium lead-in (<= 1760ms incl. onset): fits default 5.0s countdown (1850ms before "Three!") — smooth, zero mid-phrase pauses
      med: {
        solo: [
          'Get ready to smile in',
          'Give us a big smile in',
          'Strike your best pose in',
          'One great shot smile in'
        ],
        first: [
          'Here we go smile in',
          'Get ready to smile in',
          'Photo one big smile in',
          'Strike your first pose in'
        ],
        middle: [
          'Another one smile in',
          'Another one ready in',
          'Switch up your pose in',
          'Next pose big smile in',
          'Looking great smile in'
        ],
        halfway: [
          'Halfway there smile in',
          'Halfway switch poses in',
          'Another one smile in'
        ],
        penultimate: [
          'Two more big smile in',
          'Almost done smile in',
          'Two left strike a pose in'
        ],
        last: [
          'Last one big smile in',
          'Last shot big smile in',
          'One more big smile in',
          'Final shot smile in'
        ],
        retake: [
          'Take two ready to smile in',
          'Try again big smile in',
          'One more try smile in'
        ]
      },
      // Full single-beat (<= 2700ms incl. onset): fits 5.5s–6.5s countdown (2350–3350ms before "Three!")
      full: {
        solo: [
          'Welcome to the booth, big smile in',
          'One awesome shot, get ready to smile in',
          'Step right up and strike your best pose in'
        ],
        first: [
          'Here we go get ready to smile in',
          'Welcome to the booth, photo one in',
          'Look right at the camera and smile in'
        ],
        middle: [
          'Another one get ready to smile in',
          'Another one, get ready to smile in',
          'Looking great, switch up your pose in',
          'Love that energy, another one in'
        ],
        halfway: [
          'Halfway done, switch up your pose in',
          'Love these shots, another one in'
        ],
        penultimate: [
          'Just two left, give us a fun pose in',
          'Almost done, get ready to smile in'
        ],
        last: [
          'Last one get ready to smile in',
          'Last one, give your best smile in',
          'Final photo, make it your best in'
        ],
        retake: [
          'No problem, let\u2019s take that again in',
          'Take two, look right here and smile in'
        ]
      },
      // Two-beat Beat 1 (<= 2100ms, standalone sentence, NEVER ends in "in"): pairs cleanly with preThree at 7s–9.5s
      longIntro: {
        solo: [
          'Welcome strike your best pose!',
          'Step right in for one great shot!'
        ],
        first: [
          'Welcome {total} fun photos coming up!',
          'Here we go photo one of {total}!'
        ],
        middle: [
          'Looking great new pose for shot {shot}!',
          'Love that switch up your pose!',
          'Awesome time for another fun pose!'
        ],
        halfway: [
          'Halfway there change up your pose!',
          'Looking so good mix it up next!'
        ],
        penultimate: [
          'Just two shots left try a fun pose!',
          'Almost done give us a playful pose!'
        ],
        last: [
          'Final photo give it all you got!',
          'Last shot of {total} make it epic!'
        ],
        retake: [
          'No worries let\u2019s redo that shot!',
          'Take two ready to nail this photo!'
        ]
      },
      // Extended Beat 1 (for 10s+ countdowns): mentions the generous seconds on the clock (comma-smooth!)
      extIntro: {
        solo: [
          'You have {sec} seconds, grab a prop and get comfy!',
          'Take your time, {sec} seconds on the clock, gather round!'
        ],
        first: [
          'Welcome, you have {sec} seconds for photo one of {total}, grab your props!',
          'Let\u2019s do this, {sec} seconds on the clock for your first shot!'
        ],
        middle: [
          'Awesome, {sec} seconds to switch props for photo {shot} of {total}!',
          'Looking great, take {sec} seconds to try a brand new pose!'
        ],
        halfway: [
          'Halfway there, {sec} seconds to grab a new prop for shot {shot} of {total}!'
        ],
        penultimate: [
          'Two shots left, you have {sec} seconds to plan a fun pose!'
        ],
        last: [
          'Final photo, take {sec} seconds to set up your grand finale pose!',
          'Last one of {total}, {sec} seconds on the clock, make it epic!'
        ],
        retake: [
          'Take two, you have {sec} seconds to get set for this retake!'
        ]
      },
      // Optional halfway nudge for very long countdowns (>= 15s)
      midNudge: [
        'Almost time, finish up your pose!',
        'Just a few seconds left, get in position!',
        'Looking good, eyes toward the camera soon!'
      ],
      // Two-beat Beat 2 (smooth comma-free, ~1.2–1.5s incl. onset): flows cleanly into 3, 2, 1
      preThree: [
        'Get ready to smile in',
        'Ready to smile in',
        'Eyes on the camera in',
        'Hold that pose in'
      ],
      // Crisp cues at the 600ms Pose beat right before shutter
      smile: ['Smile!', 'Cheese!', 'Big smile!', 'Pose!', 'Say cheese!'],
      // Ultra-short smile cues when shots run back-to-back with zero pause (betweenSec === 0)
      smileFast: ['Smile!', 'Cheese!', 'Pose!'],
      // Short compliments between shots (fits even short pauses cleanly!)
      react: ['Nice!', 'Love it!', 'Awesome!', 'Nailed it!', 'So cute!', 'Love that!', 'Gorgeous!', 'Looking great!'],
      // Between-shot combined handoff when next countdown is short (< 4s) — fitted strictly to remaining pause!
      handoffNext: [
        'Nice one, another one coming up!',
        'Love it, switch up your pose next!',
        'Awesome, get ready for another shot!'
      ],
      handoffLast: [
        'Love it, last shot coming up next!',
        'Awesome, final photo coming up!',
        'Looking great, last one coming up!'
      ],
      handoffShortNext: ['Awesome, get ready!', 'Nice, next pose!', 'Love it, next one!'],
      handoffShortLast: ['Awesome, last one!', 'Love it, final shot!'],
      // Tap-to-advance between-shot prompts
      tapNext: [
        'Nice one, tap Next when you\u2019re ready!',
        'Love that shot, tap for the next pose!',
        'Looking great, tap Next for another one!'
      ],
      tapLast: [
        'Awesome, tap Next for your final photo!',
        'Love it, one more to go, tap Next when ready!'
      ],
      // Wrap-up after the final photo finishes capturing
      doneReview: [
        'All done, take a look at your photos!',
        'Awesome job, check out your shots!',
        'You guys looked amazing, take a peek!'
      ],
      doneSoloReview: [
        'Nailed it, take a look at your photo!',
        'Looking awesome, check out your shot!'
      ],
      doneFast: [
        'All done, looking amazing!',
        'Awesome job, your photos are ready!'
      ]
    },
    hype: {
      sample: [
        'It\u2019s party time, strike your best pose!',
        'Work it, give us your biggest smile!',
        'Lights, camera, action, let\u2019s go!'
      ],
      snap: {
        solo: ['Slay!', 'Pose!', 'Go!'],
        first: ['Party!', 'Go!', 'Pose!'],
        middle: ['Silly!', 'Vogue!', 'Slay!'],
        penultimate: ['Fierce!', 'Hype!', 'Slay!'],
        last: ['Finale!', 'Wild!', 'Cheer!'],
        retake: ['Again!', 'Slay!', 'Go!']
      },
      quick: {
        solo: ['Work it smile in', 'Star pose in', 'Big pose in'],
        first: ['Party time pose in', 'Let\u2019s go smile in'],
        middle: ['Silly face in', 'Vogue pose in', 'Work it smile in'],
        halfway: ['Silly face in', 'Switch it up in'],
        penultimate: ['Fierce pose in', 'Big energy in'],
        last: ['Jump or cheer in', 'Go wild in', 'Grand finale in'],
        retake: ['Nail it in', 'Work it in']
      },
      med: {
        solo: [
          'Showtime star pose in',
          'Work that camera smile in',
          'Red carpet pose in'
        ],
        first: [
          'Party time strike pose one in',
          'Let\u2019s go huge smiles in',
          'Bring the hype smile in'
        ],
        middle: [
          'Give us a silly face in',
          'Strike a Vogue pose in',
          'Squeeze in close and smile in',
          'Throw up peace signs in',
          'Another one silly face in'
        ],
        halfway: [
          'Halfway show a funny face in',
          'Party energy new pose in'
        ],
        penultimate: [
          'Two more dramatic pose in',
          'Almost done big energy in'
        ],
        last: [
          'Grand finale jump or cheer in',
          'Last shot go wild in',
          'Final pose give it all in'
        ],
        retake: [
          'Redemption shot nail it in',
          'Take two bring the energy in'
        ]
      },
      full: {
        solo: [
          'It\u2019s your moment, red carpet pose in',
          'Lights camera action, big smile in'
        ],
        first: [
          'Welcome to the party, pose one in',
          'Lights camera action, hot pose in'
        ],
        middle: [
          'Yasss another one, silly face in',
          'You guys are models, new pose in',
          'So good, squeeze tight and smile in'
        ],
        halfway: [
          'Halfway done, throw a peace sign in'
        ],
        penultimate: [
          'Only two left, your boldest pose in'
        ],
        last: [
          'Grand finale, jump or cheer in',
          'Last photo, cheer or go wild in'
        ],
        retake: [
          'Take two, serve your best look in'
        ]
      },
      longIntro: {
        solo: ['Lights camera celebrity pose!'],
        first: ['Party time {total} shots start strong!'],
        middle: ['On fire silly pose for shot {shot}!', 'Serve those looks new pose next!'],
        halfway: ['Halfway there squeeze in super tight!'],
        penultimate: ['Just two more give your fiercest pose!'],
        last: ['Grand finale make this one wild!'],
        retake: ['Take two turn the energy up!']
      },
      extIntro: {
        solo: ['You have {sec} seconds, grab the coolest prop and strike a star pose!'],
        first: ['Party time, {sec} seconds on the clock for shot one of {total}, grab props!'],
        middle: ['On fire, {sec} seconds to swap props and bring a wild pose for shot {shot}!'],
        halfway: ['Halfway through, {sec} seconds to mix it up for shot {shot} of {total}!'],
        penultimate: ['Two shots to go, {sec} seconds to set up something iconic!'],
        last: ['Grand finale, {sec} seconds to plan the ultimate last pose!'],
        retake: ['Round two, you have {sec} seconds to nail this look!']
      },
      midNudge: [
        'Almost showtime, lock in those poses!',
        'Few seconds left, bring the hype!'
      ],
      preThree: [
        'Work it smile in',
        'Eyes right here in',
        'Bring the energy in',
        'Hold that pose in'
      ],
      smile: ['Cheese!', 'Work it!', 'Slay!', 'Fierce!', 'Shine!', 'Big smile!'],
      smileFast: ['Cheese!', 'Slay!', 'Shine!'],
      react: ['Iconic!', 'On fire!', 'Obsessed!', 'Nailed it!', 'So good!', 'Yes!'],
      handoffNext: [
        'Iconic, another one coming up!',
        'On fire, silly pose next!',
        'Love the energy, next shot coming!'
      ],
      handoffLast: [
        'Obsessed, grand finale next!',
        'On fire, last shot coming up!'
      ],
      handoffShortNext: ['Iconic, next pose!', 'On fire, switch it up!'],
      handoffShortLast: ['Iconic, last shot!', 'On fire, finale!'],
      tapNext: [
        'Iconic, tap Next to keep the party going!',
        'Model vibes, tap Next for another shot!'
      ],
      tapLast: [
        'On fire, tap Next for the grand finale!'
      ],
      doneReview: [
        'Boom, all done, check out those iconic shots!',
        'Mic drop, take a look at your awesome photos!'
      ],
      doneSoloReview: [
        'Nailed it, check out that star shot!'
      ],
      doneFast: [
        'Boom, you guys crushed it!',
        'Iconic session, your photos are ready!'
      ]
    }
  },
  fil: {
    classic: {
      ready: ['Humanda!'],
      next: ['Susunod!'],
      smile: ['Ngiti!'],
      sample: ['Humanda!']
    },
    lively: {
      sample: [
        'Tara na, mag-ready at ngumiti!',
        'Isa pa, ipakita ang best pose ninyo!',
        'Ang ganda, tingin na sa camera!'
      ],
      snap: {
        solo: ['Handa!', 'Pose!', 'Ngiti!'],
        first: ['Tara!', 'Game!', 'Pose!'],
        middle: ['Isa pa!', 'Next!', 'Pose!'],
        penultimate: ['Dalawa!', 'Next!', 'Pose!'],
        last: ['Last!', 'Huli!', 'Pose!'],
        retake: ['Ulit!', 'Isa pa!', 'Handa!']
      },
      quick: {
        solo: ['Handa ngiti sa', 'Best pose sa'],
        first: ['Tara ngiti sa', 'Game ngiti sa'],
        middle: ['Isa pa ngiti sa', 'Next pose sa', 'Iba naman sa'],
        halfway: ['Kalahati ngiti sa', 'Isa pa ngiti sa'],
        penultimate: ['Dalawa ngiti sa', 'Malapit na sa'],
        last: ['Last one ngiti sa', 'Huling shot sa'],
        retake: ['Take two ngiti sa', 'Ulitin natin sa']
      },
      med: {
        solo: [
          'Handa na ngumiti sa',
          'Bonggang shot ngumiti sa',
          'Tingin dito big smile sa'
        ],
        first: [
          'Tara unang pose ngumiti sa',
          'Game na tingin sa camera sa',
          'Simulan na ngumiti sa'
        ],
        middle: [
          'Isa pa ngumiti na sa',
          'Ang ganda ibang pose sa',
          'Galing next pose ngumiti sa',
          'Bongga isa pang pose sa'
        ],
        halfway: [
          'Kalahati na ibang pose sa',
          'Ang ganda isa pa ngiti sa'
        ],
        penultimate: [
          'Dalawa na lang mag-pose sa',
          'Malapit na isa pang shot sa'
        ],
        last: [
          'Last one na bigay todo sa',
          'Huling shot big smile sa',
          'Last photo best pose sa'
        ],
        retake: [
          'Take two ngumiti na sa',
          'Ulitin natin best pose sa'
        ]
      },
      full: {
        solo: [
          'Welcome sa booth, tingin at ngumiti sa',
          'Super gandang shot, ihanda ang ngiti sa'
        ],
        first: [
          'Welcome unang pose, ngumiti sa',
          'Game na tayo, tingin sa camera sa'
        ],
        middle: [
          'Ang ganda isa pa, ngumiti sa',
          'Pak na pak, magpalit ng pose sa',
          'Galing susunod na pose, ngumiti sa'
        ],
        halfway: [
          'Kalahati na ibang pose, ngumiti sa'
        ],
        penultimate: [
          'Dalawang shot na lang, ngumiti sa'
        ],
        last: [
          'Huling shot na ito, bigay todo sa',
          'Last photo na, pinaka-best na pose sa'
        ],
        retake: [
          'Walang problema, ulitin natin sa'
        ]
      },
      longIntro: {
        solo: ['Welcome pumwesto para sa shot!'],
        first: ['Welcome may {total} shots tayo game na!'],
        middle: ['Ang ganda bagong pose para sa shot {shot}!', 'Galing magpalit ng pose ngayon!'],
        halfway: ['Kalahati na ibang style naman!'],
        penultimate: ['Dalawa na lang masayang pose naman!'],
        last: ['Huling shot na bigay todo best pose!'],
        retake: ['Take two pumwesto ulit galingan!']
      },
      extIntro: {
        solo: ['May {sec} seconds kayo, kumuha ng props at pumwesto!'],
        first: ['Welcome, may {sec} seconds para sa unang shot ng {total}, kumuha ng props!'],
        middle: ['Ang ganda, may {sec} seconds para magpalit ng props sa shot {shot} ng {total}!'],
        halfway: ['Kalahati na, {sec} seconds para sa bagong pose sa shot {shot} ng {total}!'],
        penultimate: ['Dalawa na lang, may {sec} seconds pa para mag-pose!'],
        last: ['Huling shot na, {sec} seconds para sa grand finale pose!'],
        retake: ['Take two, may {sec} seconds kayo para pumwesto ulit!']
      },
      midNudge: [
        'Malapit na, ihanda na ang pose ninyo!',
        'Ilang segundo na lang, tingin na sa camera!'
      ],
      preThree: [
        'Mag-ready at ngumiti sa',
        'Tingin sa camera sa',
        'Hold that pose sa'
      ],
      smile: ['Ngiti!', 'Cheese!', 'Pose!', 'Ganda!', 'Big smile!'],
      smileFast: ['Ngiti!', 'Cheese!', 'Pose!'],
      react: ['Ganda!', 'Galing!', 'Bagay!', 'Ayos!', 'Ang cute!', 'Pak na pak!'],
      handoffNext: [
        'Ang ganda, isa pa next!',
        'Pak na pak, next pose na!',
        'Galing, susunod na shot!'
      ],
      handoffLast: [
        'Ang ganda, last shot na next!',
        'Pak na pak, huling photo na!'
      ],
      handoffShortNext: ['Ganda, isa pa!', 'Galing, next pose!'],
      handoffShortLast: ['Ganda, last one!', 'Galing, huli na!'],
      tapNext: [
        'Ang ganda, i-tap ang Next kapag ready na!',
        'Pak na pak, i-tap para sa susunod na pose!'
      ],
      tapLast: [
        'Galing, i-tap ang Next para sa huling shot!'
      ],
      doneReview: [
        'Tapos na, tingnan ang mga shots ninyo!',
        'Ang gaganda ninyo, silipin ang mga photos!'
      ],
      doneSoloReview: [
        'Galing, tingnan ang photo ninyo!'
      ],
      doneFast: [
        'Tapos na, ang gaganda ninyo!',
        'Ayos, ready na ang mga photos ninyo!'
      ]
    },
    hype: {
      sample: [
        'Party time na, ipakita ang best awra!',
        'Pak na pak, bigay todo na ngiti!'
      ],
      snap: {
        solo: ['Awra!', 'Bongga!', 'Pose!'],
        first: ['Game!', 'Awra!', 'Tara!'],
        middle: ['Wacky!', 'Awra!', 'Isa pa!'],
        penultimate: ['Dalawa!', 'Todo!', 'Hataw!'],
        last: ['Finale!', 'Todo!', 'Hataw!'],
        retake: ['Ulit!', 'Bawi!', 'Awra!']
      },
      quick: {
        solo: ['Best awra sa', 'Model pose sa'],
        first: ['Party awra sa', 'Big smile sa'],
        middle: ['Wacky face sa', 'Fierce pose sa', 'Dikit-dikit sa'],
        halfway: ['Wacky na sa', 'Ibang awra sa'],
        penultimate: ['Fierce na sa', 'Todo energy sa'],
        last: ['Todo bigay sa', 'Last shot sa'],
        retake: ['Bawi tayo sa', 'Best awra sa']
      },
      med: {
        solo: [
          'Showtime best awra ninyo sa',
          'Model vibes bonggang ngiti sa'
        ],
        first: [
          'Party time unang awra sa',
          'Game na game big energy sa'
        ],
        middle: [
          'Isa pa wacky face naman sa',
          'Pak fierce pose naman sa',
          'Dikit-dikit na ngumiti sa',
          'Hataw peace sign o wacky sa'
        ],
        halfway: [
          'Kalahati na wacky pose sa'
        ],
        penultimate: [
          'Dalawa na lang fierce pose sa'
        ],
        last: [
          'Grand finale todo bigay sa',
          'Last shot sigaw o talon sa'
        ],
        retake: [
          'Take two mas bonggang awra sa'
        ]
      },
      full: {
        solo: ['Spotlight sa inyo, pinaka-bonggang awra sa'],
        first: ['Welcome sa party, todo ngiti sa'],
        middle: ['Pak na pak, wacky o fun pose sa'],
        halfway: ['Kalahati na, dikit-dikit at wacky sa'],
        penultimate: ['Dalawa na lang, fierce model pose sa'],
        last: ['Grand finale na, bigay todo sa'],
        retake: ['Take two, mas fierce na pose sa']
      },
      longIntro: {
        solo: ['Showtime pang-artista na pose!'],
        first: ['Party time {total} shots simulan natin!'],
        middle: ['Pak na pak wacky pose sa shot {shot}!'],
        halfway: ['Kalahati na dikit-dikit na kayo!'],
        penultimate: ['Dalawa na lang fiercest pose ninyo!'],
        last: ['Grand finale todo bigay na ito!'],
        retake: ['Take two mas mataas na energy!']
      },
      extIntro: {
        solo: ['May {sec} seconds kayo, kumuha ng props at mag-model pose!'],
        first: ['Party time, {sec} seconds para sa unang shot ng {total}, kumuha ng props!'],
        middle: ['Ang saya, {sec} seconds para magpalit ng props sa shot {shot} ng {total}!'],
        halfway: ['Kalahati na, {sec} seconds para sa wacky pose sa shot {shot} ng {total}!'],
        penultimate: ['Dalawa na lang, {sec} seconds para mag-plano ng bonggang pose!'],
        last: ['Grand finale, {sec} seconds para sa ultimate last pose!'],
        retake: ['Take two, {sec} seconds para mas bongga ang kuha!']
      },
      midNudge: ['Malapit na, lock in na ang awra ninyo!'],
      preThree: ['Awra na ngumiti sa', 'Tingin sa camera sa', 'Todo energy sa'],
      smile: ['Pak!', 'Cheese!', 'Awra!', 'Bongga!', 'Big smile!'],
      smileFast: ['Pak!', 'Cheese!', 'Awra!'],
      react: ['Pak!', 'Bongga!', 'Solid!', 'Pak na pak!', 'Model vibes!'],
      handoffNext: [
        'Pak na pak, wacky naman next!',
        'Bongga, magpalit ng pose next!'
      ],
      handoffLast: [
        'Bongga, grand finale na next!'
      ],
      handoffShortNext: ['Pak, wacky naman!', 'Bongga, next pose!'],
      handoffShortLast: ['Pak, last shot na!', 'Bongga, finale na!'],
      tapNext: ['Pak na pak, i-tap ang Next para sa susunod na shot!'],
      tapLast: ['Bongga, i-tap ang Next para sa grand finale!'],
      doneReview: ['Boom, tapos na, tingnan ang bonggang shots ninyo!'],
      doneSoloReview: ['Pak na pak, tingnan ang star shot ninyo!'],
      doneFast: ['Boom, ang gaganda ninyo, ready na ang photos!']
    }
  }
};

function voiceHostCleanStyle(v) {
  return v === 'classic' || v === 'hype' ? v : 'lively';
}

function voiceHostPick(bucketKey, list) {
  if (!Array.isArray(list) || !list.length) return '';
  if (list.length === 1) return list[0];
  var recent = _vhRecent[bucketKey] || [];
  var pool = [];
  var i;
  for (i = 0; i < list.length; i++) {
    if (recent.indexOf(i) === -1) pool.push(i);
  }
  if (!pool.length) {
    // Allow everything except the immediately previous pick
    var lastIdx = recent.length ? recent[recent.length - 1] : -1;
    for (i = 0; i < list.length; i++) {
      if (i !== lastIdx) pool.push(i);
    }
  }
  if (!pool.length) pool.push(0);
  var chosen = pool[Math.floor(Math.random() * pool.length)];
  recent.push(chosen);
  var maxKeep = Math.max(1, Math.min(3, list.length - 1));
  while (recent.length > maxKeep) recent.shift();
  _vhRecent[bucketKey] = recent;
  return list[chosen];
}

function voiceHostFormat(tpl, vars) {
  return String(tpl || '').replace(/\{(\w+)\}/g, function (_, k) {
    return vars && vars[k] !== undefined ? String(vars[k]) : '';
  });
}

// Calibrated against real Windows SAPI / Web Speech / Android / iOS TTS audio end times + ~180ms onset:
// accounts for word boundaries, character length, internal comma pauses (~580ms), and internal sentence breaks (~960ms).
function voiceHostEstimateMs(text, rate) {
  var s = String(text || '').trim();
  if (!s) return 0;
  var real = voiceHostMeasure(s);     // a recording of this exact line: its real length, no guessing
  if (real > 0) return Math.round(real + 60);
  var body = s.replace(/[!?,.;:]+$/g, '');
  var words = body.split(/\s+/).filter(Boolean).length;
  var chars = body.replace(/[^A-Za-z0-9\u00C0-\u024F]/g, '').length;
  var commas = (body.match(/,/g) || []).length;
  var breaks = (body.match(/[!?.:;]/g) || []).length;
  var r = Number(rate) > 0.5 ? Number(rate) : 1;
  return Math.round(180 + (260 + words * 75 + chars * 46 + commas * 580 + breaks * 960) / r);
}

// Picks a line (anti-repeat) whose real calibrated spoken time fits inside windowMs; '' if none fits.
function voiceHostPickFit(bucketKey, list, vars, windowMs, rate) {
  if (!Array.isArray(list) || !list.length || !(windowMs > 0)) return '';
  var fit = [], i, txt;
  for (i = 0; i < list.length; i++) {
    txt = voiceHostFormat(list[i], vars);
    if (voiceHostMeasure(txt) < 0) continue;       // the natural voice has no recording of this line (e.g. a timer length that was not recorded)
    if (voiceHostEstimateMs(txt, rate) <= windowMs) fit.push(txt);
  }
  return fit.length ? voiceHostPick(bucketKey + ':fit', fit) : '';
}

// Expressive rate + pitch per cue role so the virtual host sounds lively and upbeat rather than flat.
function voiceHostProsody(style, kind, num) {
  var st = voiceHostCleanStyle(style);
  if (st === 'classic') return { rate: 1, pitch: 1 };
  var hype = st === 'hype';
  if (kind === 'num') {
    if (num === 3) return { rate: hype ? 1.09 : 1.06, pitch: hype ? 1.12 : 1.08 };
    if (num === 2) return { rate: hype ? 1.11 : 1.08, pitch: hype ? 1.18 : 1.13 };
    if (num === 1) return { rate: hype ? 1.13 : 1.10, pitch: hype ? 1.24 : 1.18 };
    return { rate: hype ? 1.08 : 1.06, pitch: hype ? 1.08 : 1.05 };
  }
  if (kind === 'smile') return { rate: hype ? 1.09 : 1.08, pitch: hype ? 1.24 : 1.19 };
  if (kind === 'react' || kind === 'done') return { rate: hype ? 1.12 : 1.10, pitch: hype ? 1.17 : 1.13 };
  return { rate: hype ? 1.14 : 1.12, pitch: hype ? 1.15 : 1.10 };
}

// Score installed voices when Automatic is selected:
// Strongly prefer local voices (zero venue Wi-Fi latency / works offline), while picking warm natural voices
// over flat or macOS novelty voices. Online/Neural voices still win when only network voices exist.
function voiceHostScoreVoice(v, lang, style) {
  if (!v || !v.name) return -999;
  var name = String(v.name || '');
  var vLang = String(v.lang || '');
  var score = 0;
  var lively = voiceHostCleanStyle(style) !== 'classic';

  // Local on-device voice = instant response with no venue Wi-Fi lag
  if (v.localService) score += 60;

  // Avoid macOS/iOS novelty & robotic voices
  if (/\b(albert|bad news|bahh|bells|boing|bubbles|cellos|fred|good news|jester|junior|organ|ralph|superstar|trinoids|whisper|wobble|zarvox|espeak)\b/i.test(name)) {
    score -= 140;
  }
  // High-quality neural / natural / enhanced voices
  if (/\b(natural|neural|premium|enhanced|siri)\b/i.test(name)) score += 36;
  if (/google/i.test(name)) score += 24;
  // Friendly, clear voices across Windows, macOS, iOS, Android
  if (lang === 'fil') {
    if (/\b(blessica|angelo|fil|tl-ph)\b/i.test(name + ' ' + vLang)) score += 28;
  } else {
    if (/\b(aria|jenny|ava|emma|samantha|zoe|nicky|allison|karen|tessa|eva|zira|hazel|susan|serena|victoria|maya|cora)\b/i.test(name)) score += 32;
    if (/^en[-_]US$/i.test(vLang)) score += 8;
    // Windows Microsoft David is notoriously flat in lively mode when Zira/Hazel/Eva are installed locally
    if (lively && /\bdavid\b/i.test(name)) score -= 22;
  }
  // Slightly prefer brighter Google TTS Android local voices (sfg/tpf/iol/iob/fis) over generic order
  if (/-x-(sfg|tpf|iol|iob|fis)-local/i.test(name)) score += 10;
  return score;
}

function voiceHostPickBest(list, savedName, lang, style) {
  if (!Array.isArray(list) || !list.length) return null;
  var i;
  if (savedName) {
    for (i = 0; i < list.length; i++) {
      if (list[i] && list[i].name === savedName) return list[i];
    }
  }
  var best = list[0];
  var bestScore = voiceHostScoreVoice(best, lang, style);
  for (i = 1; i < list.length; i++) {
    var sc = voiceHostScoreVoice(list[i], lang, style);
    if (sc > bestScore) { bestScore = sc; best = list[i]; }
  }
  return best;
}

// Shot role mapping:
// 1-shot -> solo
// 2-shot -> first, last
// 3-shot -> first, middle, last
// 4-shot -> first, middle ("Another one!"), penultimate (2 left), last
// 6-shot -> first, middle, middle, halfway (shot 4 of 6 = 3 done / 3 left), penultimate, last
function voiceHostShotRole(index, totalShots, retake) {
  var total = Math.max(1, Number(totalShots) || 1);
  var idx = Math.max(0, Number(index) || 0);
  if (retake) return 'retake';
  if (total === 1) return 'solo';
  if (idx === 0) return 'first';
  if (idx >= total - 1) return 'last';
  if (total >= 4 && idx === total - 2) return 'penultimate';
  if (total >= 5 && idx === Math.floor(total / 2)) return 'halfway';
  return 'middle';
}

function voiceHostBucket(bank, group, role) {
  var g = bank && bank[group];
  if (!g) return [];
  if (g[role] && g[role].length) return g[role];
  if (role === 'halfway' || role === 'penultimate') {
    if (g.middle && g.middle.length) return g.middle;
  }
  return g.first || g.solo || [];
}

// Returns a complete standalone sample line for Setup toggles (Style / Language / Voice).
function voiceHostSampleGreet(lang, style) {
  var lg = lang === 'fil' ? 'fil' : 'en';
  var st = voiceHostCleanStyle(style);
  var bank = (VOICE_HOST_LINES[lg] || VOICE_HOST_LINES.en)[st] || VOICE_HOST_LINES.en.lively;
  var list = (bank && bank.sample) || ['Get ready!'];
  return {
    text: voiceHostPick(lg + ':' + st + ':sample', list),
    prosody: voiceHostProsody(st, 'intro')
  };
}

// Plans all timed cues for a single shot countdown so dialogue fits naturally into totalSec without EVER cutting off before 3, 2, 1.
function voiceHostPlanShot(opts) {
  opts = opts || {};
  var lang = opts.lang === 'fil' ? 'fil' : 'en';
  var style = voiceHostCleanStyle(opts.style);
  var countMode = opts.countMode === 'all' ? 'all' : '3';
  var totalSec = Math.max(1, Number(opts.totalSec) || 5);
  var totalShots = Math.max(1, Number(opts.totalShots) || 1);
  var index = Math.max(0, Number(opts.index) || 0);
  var retake = !!opts.retake;
  var minStartDelayMs = Math.max(0, Math.min(1200, Number(opts.minStartDelayMs) || 0));
  var tightAfter = !!opts.tightAfter;   // true when betweenSec === 0 on multi-shot: pick ultra-short smile cue
  var langPack = VOICE_HOST_LINES[lang] || VOICE_HOST_LINES.en;

  if (style === 'classic') {
    var cl = langPack.classic;
    var hasRoom = countMode !== 'all' && totalSec >= 5;
    return {
      style: 'classic',
      lang: lang,
      role: voiceHostShotRole(index, totalShots, retake),
      intro: hasRoom ? { text: index > 0 && !retake ? cl.next[0] : cl.ready[0], prosody: { rate: 1, pitch: 1 }, delayMs: minStartDelayMs } : null,
      mid: null,
      preThree: null,
      smile: { text: cl.smile[0], prosody: { rate: 1, pitch: 1 } }
    };
  }

  var bank = langPack[style] || langPack.lively;
  var role = voiceHostShotRole(index, totalShots, retake);
  var vars = { shot: index + 1, total: totalShots, left: Math.max(1, totalShots - index), sec: Math.round(totalSec) };
  var introProsody = voiceHostProsody(style, 'intro');
  var smileList = tightAfter && bank.smileFast && bank.smileFast.length ? bank.smileFast : bank.smile;
  var smileText = voiceHostPick(lang + ':' + style + ':smile' + (tightAfter ? ':fast' : ''), smileList);
  var plan = {
    style: style,
    lang: lang,
    role: role,
    intro: null,
    mid: null,
    preThree: null,
    smile: { text: smileText, prosody: voiceHostProsody(style, 'smile') }
  };

  // When counting every number ("5, 4, 3, 2, 1"), skip pre-3 chatter so numbers stay crisp.
  if (countMode === 'all') return plan;

  // Time available in ms before "Three!" fires at left = 3000 + VOICE_HOST_LEAD_MS, minus any still-finishing previous utterance
  var totalMs = totalSec * 1000;
  var preThreeWindowMs = totalMs - (3000 + VOICE_HOST_LEAD_MS);
  var availWindowMs = preThreeWindowMs - minStartDelayMs;

  if (availWindowMs < 680) {
    // 2s–3.5s (or previous utterance still finishing): no room before "Three!"
    return plan;
  }

  // Single-beat tiers (4.0s – 6.5s): strictly require est <= availWindowMs - 70ms so "Three!" NEVER clips the final syllable!
  if (preThreeWindowMs < 3600) {
    var tiers = availWindowMs >= 2150 ? ['full', 'med', 'quick', 'snap']
      : (availWindowMs >= 1450 ? ['med', 'quick', 'snap']
        : (availWindowMs >= 1020 ? ['quick', 'snap'] : ['snap']));
    var fitWindow = availWindowMs - 70;
    for (var ti = 0; ti < tiers.length; ti++) {
      var tierText = voiceHostPickFit(lang + ':' + style + ':' + tiers[ti] + ':' + role, voiceHostBucket(bank, tiers[ti], role), vars, fitWindow, introProsody.rate);
      if (!tierText) continue;
      var tierEst = voiceHostEstimateMs(tierText, introProsody.rate);
      var spare = fitWindow - tierEst;
      // Right-align gently only when plenty of extra room exists, never pushing past fitWindow
      var extraDelay = spare > 420 ? Math.min(tiers[ti] === 'full' ? 450 : 320, Math.round((spare - 220) * 0.5)) : 0;
      plan.intro = { text: tierText, prosody: introProsody, delayMs: minStartDelayMs + Math.max(0, extraDelay) };
      return plan;
    }
    return plan;
  }

  // >= 7.0s (3850ms+ before "Three!"): Two-beat host dialogue!
  // Beat 1 at t=minStartDelayMs: complete standalone sentence (NEVER ends in "in"/"sa").
  // Beat 2 right before "Three!": smooth comma-free "Get ready to smile in" flowing directly into 3, 2, 1!
  var isExt = totalSec >= 10;
  var bridgeText = voiceHostPick(lang + ':' + style + ':preThree', bank.preThree);
  var bridgeEst = voiceHostEstimateMs(bridgeText, introProsody.rate);
  // Leave Beat 2 full room + 140ms breath before "Three!"
  var bridgeLead = Math.max(1200, Math.min(1800, bridgeEst + 140));
  var preThreeAtMs = 3000 + VOICE_HOST_LEAD_MS + bridgeLead;
  var beat1AvailMs = totalMs - preThreeAtMs - minStartDelayMs - 160;

  // Beat 1 must ONLY come from standalone sentence groups (extIntro / longIntro / snap) so it never ends with "in" before preThree.
  var beat1Groups = isExt ? ['extIntro', 'longIntro', 'snap'] : ['longIntro', 'snap'];
  var b1Text = '';
  for (var bi = 0; bi < beat1Groups.length && !b1Text; bi++) {
    b1Text = voiceHostPickFit(lang + ':' + style + ':' + beat1Groups[bi] + ':' + role, voiceHostBucket(bank, beat1Groups[bi], role), vars, beat1AvailMs, introProsody.rate);
  }
  if (b1Text && beat1AvailMs >= 750) {
    plan.intro = { text: b1Text, prosody: introProsody, delayMs: minStartDelayMs };
    plan.preThree = { text: bridgeText, prosody: introProsody, atLeftMs: preThreeAtMs };
  } else {
    var singleGroups = ['full', 'med', 'quick', 'snap'];
    for (var si = 0; si < singleGroups.length && !plan.intro; si++) {
      var stxt = voiceHostPickFit(lang + ':' + style + ':' + singleGroups[si] + ':' + role, voiceHostBucket(bank, singleGroups[si], role), vars, availWindowMs - 70, introProsody.rate);
      if (stxt) plan.intro = { text: stxt, prosody: introProsody, delayMs: minStartDelayMs };
    }
  }

  // Very long timers (>= 15s): add a friendly mid-countdown nudge well between Beat 1 and Beat 2
  if (totalSec >= 15 && plan.preThree && bank.midNudge && bank.midNudge.length) {
    var midAtLeft = Math.min(9500, Math.max(preThreeAtMs + 3400, Math.round(totalMs * 0.45)));
    var midText = voiceHostPickFit(lang + ':' + style + ':midNudge', bank.midNudge, vars, midAtLeft - preThreeAtMs - 240, introProsody.rate);
    if (midText && totalMs - midAtLeft >= 4800) {
      plan.mid = {
        text: midText,
        prosody: introProsody,
        atLeftMs: midAtLeft
      };
    }
  }
  return plan;
}

// Plans the optional spoken reaction / next-shot handoff during the pause between shots.
// `pauseMs` is the REMAINING pause time AFTER the previous Smile cue finishes — strictly fits lines inside it!
function voiceHostPlanBetween(opts) {
  opts = opts || {};
  var style = voiceHostCleanStyle(opts.style);
  if (style === 'classic') return null;
  var lang = opts.lang === 'fil' ? 'fil' : 'en';
  var bank = (VOICE_HOST_LINES[lang] || VOICE_HOST_LINES.en)[style] || VOICE_HOST_LINES.en.lively;
  var index = Math.max(0, Number(opts.index) || 0);
  var totalShots = Math.max(1, Number(opts.totalShots) || 1);
  if (index >= totalShots - 1) return null;
  var nextIsLast = (index + 1) === (totalShots - 1);
  var tapMode = !!opts.tapMode;
  var pauseMs = Math.max(0, Number(opts.pauseMs) || 0);
  var nextTimerSec = Math.max(1, Number(opts.nextTimerSec) || 5);
  var countMode = opts.countMode === 'all' ? 'all' : '3';
  var prosody = voiceHostProsody(style, 'react');

  if (tapMode) {
    var tapKey = nextIsLast ? 'tapLast' : 'tapNext';
    return { text: voiceHostPick(lang + ':' + style + ':' + tapKey, bank[tapKey]), prosody: prosody };
  }

  // Leave >= 240ms clean breathing room before the next shot's countdown begins
  var fitBudget = pauseMs - 240;
  if (fitBudget < 680) return null;

  // If the next shot's timer is too short for a pre-3 intro (< 4s) or counts every number,
  // deliver a fitted handoff right here during the pause!
  var nextHasNoIntro = countMode === 'all' || nextTimerSec < 4;
  if (nextHasNoIntro) {
    var hOrder = nextIsLast ? ['handoffLast', 'handoffShortLast', 'react'] : ['handoffNext', 'handoffShortNext', 'react'];
    for (var hi = 0; hi < hOrder.length; hi++) {
      var hTxt = voiceHostPickFit(lang + ':' + style + ':' + hOrder[hi], bank[hOrder[hi]], null, fitBudget, prosody.rate);
      if (hTxt) return { text: hTxt, prosody: prosody };
    }
    return null;
  }

  // Next shot has its own pre-3 dialogue: pick a short, punchy compliment guaranteed to finish cleanly before the next shot
  var rTxt = voiceHostPickFit(lang + ':' + style + ':react', bank.react, null, fitBudget, prosody.rate);
  return rTxt ? { text: rTxt, prosody: prosody } : null;
}

// Plans the enthusiastic wrap-up line once all shots in the session are captured.
function voiceHostPlanDone(opts) {
  opts = opts || {};
  var style = voiceHostCleanStyle(opts.style);
  if (style === 'classic') return null;
  var lang = opts.lang === 'fil' ? 'fil' : 'en';
  var bank = (VOICE_HOST_LINES[lang] || VOICE_HOST_LINES.en)[style] || VOICE_HOST_LINES.en.lively;
  var totalShots = Math.max(1, Number(opts.totalShots) || 1);
  var key = opts.skippedReview ? 'doneFast' : (totalShots === 1 ? 'doneSoloReview' : 'doneReview');
  return {
    text: voiceHostPick(lang + ':' + style + ':' + key, bank[key]),
    prosody: voiceHostProsody(style, 'done')
  };
}

// Builds a live Setup preview sequence for "Hear the voice", cycling Shot 1 -> Another one -> Last shot.
function voiceHostPreviewSeq(opts) {
  opts = opts || {};
  var lang = opts.lang === 'fil' ? 'fil' : 'en';
  var style = voiceHostCleanStyle(opts.style);
  var countMode = opts.countMode === 'all' ? 'all' : '3';
  var totalShots = Math.max(1, Number(opts.totalShots) || 4);
  var nums = VOICE_HOST_NUMS[lang] || VOICE_HOST_NUMS.en;

  if (style === 'classic') {
    var cl = (VOICE_HOST_LINES[lang] || VOICE_HOST_LINES.en).classic;
    return [
      { atMs: 0, text: cl.ready[0], prosody: { rate: 1, pitch: 1 } },
      { atMs: 1400, text: nums[3], prosody: { rate: 1, pitch: 1 } },
      { atMs: 2400, text: nums[2], prosody: { rate: 1, pitch: 1 } },
      { atMs: 3400, text: nums[1], prosody: { rate: 1, pitch: 1 } },
      { atMs: 4400, text: cl.smile[0], prosody: { rate: 1, pitch: 1 } }
    ];
  }

  // Cycle preview between first shot, middle shot ("Another one!"), and final shot when multi-shot
  var sampleIdx = 0;
  if (totalShots > 1) {
    var cycle = totalShots >= 3 ? [0, 1, totalShots - 1] : [0, totalShots - 1];
    var pickAt = typeof opts.previewIndex === 'number' ? opts.previewIndex : (_vhPreviewSeqIdx++);
    sampleIdx = cycle[Math.abs(pickAt) % cycle.length];
  }
  var baseSec = sampleIdx === 0 ? (Number(opts.firstTimerSec) || 5) : (Number(opts.timerSec) || 5);
  var previewSec = countMode === 'all' ? 5 : Math.max(4, Math.min(7, baseSec));
  var plan = voiceHostPlanShot({
    index: sampleIdx,
    totalShots: totalShots,
    totalSec: previewSec,
    retake: false,
    lang: lang,
    style: style,
    countMode: '3'
  });

  var seq = [];
  var t = 0;
  if (plan.intro) {
    seq.push({ atMs: 0, text: plan.intro.text, prosody: plan.intro.prosody });
    t = Math.max(950, voiceHostEstimateMs(plan.intro.text, plan.intro.prosody.rate) + 180);
  }
  if (plan.preThree) {
    seq.push({ atMs: t, text: plan.preThree.text, prosody: plan.preThree.prosody });
    t += Math.max(1250, voiceHostEstimateMs(plan.preThree.text, plan.preThree.prosody.rate) + 160);
  }
  seq.push({ atMs: t, text: nums[3], prosody: voiceHostProsody(style, 'num', 3) });
  seq.push({ atMs: t + 1000, text: nums[2], prosody: voiceHostProsody(style, 'num', 2) });
  seq.push({ atMs: t + 2000, text: nums[1], prosody: voiceHostProsody(style, 'num', 1) });
  seq.push({ atMs: t + 3000, text: plan.smile.text, prosody: plan.smile.prosody });
  return seq;
}
