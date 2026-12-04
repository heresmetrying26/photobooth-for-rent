// ---- Virtual Host Voice Countdown Engine (dslrBooth-style lively dialogue) ----
// Provides shot-aware and timer-aware dialogue ("Another one! Get ready to smile in... 3, 2, 1!"),
// lively prosody (rate & rising pitch), smart local-first voice ranking, and anti-repeat variety
// across English ('en') and Tagalog ('fil') in three styles: 'lively', 'hype', and 'classic'.
// Pasted into the booth script via /*@include sound/voice-host.js*/ — top-level `var` and `function` only.

var VOICE_HOST_LEAD_MS = 150;   // speech starts slightly ahead of the visual tick so the word lands on the number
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
        'Here we go! Get ready to smile!',
        'Another one! Get ready to smile!',
        'Looking great! Strike your best pose!'
      ],
      // Ultra-short (<= 780ms): fits 4.0s countdown (850ms before "Three!")
      snap: {
        solo: ['Get ready!', 'Big smile!', 'Pose time!'],
        first: ['Get ready!', 'Let\u2019s go!', 'Big smile!'],
        middle: ['Next one!', 'Next pose!', 'Smile!'],
        penultimate: ['Two left!', 'Two more!', 'Next pose!'],
        last: ['Last one!', 'Final shot!', 'Best pose!'],
        retake: ['Try again!', 'Take two!', 'Once more!']
      },
      // Quick lead-in (<= 1220ms): fits 4.5s countdown (1350ms before "Three!")
      quick: {
        solo: ['Get ready! Smile in', 'Best pose! Ready in', 'Big smile in'],
        first: ['Here we go! Smile in', 'Photo one! Ready in', 'Let\u2019s go! Smile in'],
        middle: ['Another one! Smile in', 'Next pose! Ready in', 'Switch it up in'],
        halfway: ['Halfway! Next pose in', 'Another one! Smile in'],
        penultimate: ['Two more! Smile in', 'Almost done! Ready in'],
        last: ['Last one! Smile in', 'Final shot! Ready in', 'Best pose! Ready in'],
        retake: ['Take two! Smile in', 'Try again! Ready in']
      },
      // Medium lead-in (<= 1740ms): fits default 5.0s–5.5s countdown (1850–2350ms before "Three!")
      med: {
        solo: [
          'Here we go! Get ready to smile in',
          'Strike your best pose! Ready in',
          'One great shot! Smile in',
          'Look right here! Big smile in'
        ],
        first: [
          'Here we go! Get ready to smile in',
          'Photo one! Get ready to smile in',
          'Let\u2019s start! Strike a pose in',
          'Look right here! Big smile in'
        ],
        middle: [
          'Another one! Get ready to smile in',
          'Looking great! Next pose in',
          'Awesome! Switch your pose in',
          'Love it! Another one in',
          'Nice! Get ready to smile in'
        ],
        halfway: [
          'Halfway! Switch your pose in',
          'Halfway! Another one, smile in',
          'You\u2019re glowing! Next pose in'
        ],
        penultimate: [
          'Two more! Get ready to smile in',
          'Almost done! Another one in',
          'Two left! Strike a pose in'
        ],
        last: [
          'Last one! Give your best smile in',
          'Final shot! Best pose in',
          'One more! Big smile in',
          'Last shot! Give it your all in'
        ],
        retake: [
          'Take two! Get ready to smile in',
          'No worries! Try again in',
          'Let\u2019s nail it! Smile in'
        ]
      },
      // Full single-beat (<= 2650ms): fits 6.0s–6.5s countdown (2850–3350ms before "Three!")
      full: {
        solo: [
          'Welcome! Give me your biggest smile in',
          'One awesome shot! Look right here in',
          'Step right up and strike your best pose in'
        ],
        first: [
          'Welcome! Get ready for photo one in',
          'Here we go! Look at the camera and smile in',
          'Let\u2019s make memories! Strike pose one in'
        ],
        middle: [
          'Looking fabulous! Another one, smile in',
          'Love that energy! Switch up your pose in',
          'You look great! Another one, ready in',
          'Awesome pose! Get ready for the next in'
        ],
        halfway: [
          'Halfway done! Switch up your pose in',
          'Love these shots! Another one, smile in'
        ],
        penultimate: [
          'Just two left! Give us a fun pose in',
          'Almost done! Another one, smile in'
        ],
        last: [
          'Final photo! Give your biggest smile in',
          'Last shot! Make it your best pose in',
          'One last photo! Go all out and smile in'
        ],
        retake: [
          'No problem! Let\u2019s take that again in',
          'Take two! Look right here and smile in'
        ]
      },
      // Two-beat Beat 1 (standalone sentence, NEVER ends in "in"): pairs with preThree for 7s–9.5s countdowns
      longIntro: {
        solo: [
          'Welcome! Strike your best pose!',
          'Step right in for one great shot!'
        ],
        first: [
          'Welcome! {total} fun photos coming up!',
          'Here we go! Strike photo one of {total}!'
        ],
        middle: [
          'Looking great! New pose for shot {shot}!',
          'Ooh, love that! Switch up your pose!',
          'Awesome! Ready for another fun pose!'
        ],
        halfway: [
          'Halfway there! Change up your pose!',
          'Looking so good! Mix it up next!'
        ],
        penultimate: [
          'Just two shots left! Try a fun pose!',
          'Almost done! Give us a playful pose!'
        ],
        last: [
          'Final photo! Give it all you got!',
          'Last shot of {total}! Make it epic!'
        ],
        retake: [
          'No worries! Let\u2019s redo that shot!',
          'Take two! Ready to nail this photo!'
        ]
      },
      // Extended Beat 1 (for 10s+ countdowns): mentions the generous seconds on the clock
      extIntro: {
        solo: [
          'You\u2019ve got {sec} seconds! Grab a prop and get comfy!',
          'Take your time, {sec} seconds on the clock! Gather round!'
        ],
        first: [
          'Welcome! You\u2019ve got {sec} seconds for photo one of {total}. Grab your props!',
          'Let\u2019s do this! {sec} seconds on the clock for your first shot!'
        ],
        middle: [
          'Awesome! {sec} seconds to switch props for photo {shot} of {total}!',
          'Looking great! Take {sec} seconds to try a brand new pose!'
        ],
        halfway: [
          'Halfway there! {sec} seconds to grab a new prop for shot {shot} of {total}!'
        ],
        penultimate: [
          'Two shots left! You\u2019ve got {sec} seconds to plan a fun pose!'
        ],
        last: [
          'Final photo! Take {sec} seconds to set up your grand finale pose!',
          'Last one of {total}! {sec} seconds on the clock, make it epic!'
        ],
        retake: [
          'Take two! You\u2019ve got {sec} seconds to get set for this retake!'
        ]
      },
      // Optional halfway nudge for very long countdowns (>= 15s)
      midNudge: [
        'Almost time! Finish up your pose!',
        'Just a few seconds left, get in position!',
        'Looking good! Eyes toward the camera soon!'
      ],
      // Two-beat Beat 2 (~1.3–1.6s before "Three!"): flows cleanly into 3, 2, 1
      preThree: [
        'Get ready to smile in',
        'Eyes on the lens! Ready in',
        'Hold that pose! Smile in',
        'Look right here! Ready in'
      ],
      // Crisp 1–2 word cues at the 600ms Pose beat right before shutter
      smile: ['Smile!', 'Say cheese!', 'Big smile!', 'Cheese!', 'Pose!', 'Gorgeous!'],
      // Between-shot compliments when next countdown has its own lead-in (>= 4s)
      react: ['Looking great!', 'Love that one!', 'Ooh, nice!', 'Nailed it!', 'Awesome!', 'So cute!', 'Fabulous!', 'You\u2019re glowing!'],
      // Between-shot combined handoff when next countdown is short (< 4s)
      handoffNext: [
        'Nice one! Another one coming up, get ready!',
        'Love it! Switch up your pose for the next shot!',
        'Awesome! Get ready for another photo!',
        'Looking good! Next pose coming right up!'
      ],
      handoffLast: [
        'Love it! Last shot coming up, make it your best!',
        'Awesome! One final photo coming up, go all out!',
        'Looking great! Ready for the last shot!'
      ],
      handoffShortNext: ['Nice one! Next pose!', 'Love it! Another one!', 'Awesome! Get ready!'],
      handoffShortLast: ['Awesome! Last one next!', 'Love it! Final shot next!'],
      // Tap-to-advance between-shot prompts
      tapNext: [
        'Ooh, nice one! Tap Next when you\u2019re ready!',
        'Love that shot! Tap for the next pose!',
        'Looking great! Tap Next for another one!'
      ],
      tapLast: [
        'Awesome! Tap Next for your final photo!',
        'Love it! One more to go, tap Next when ready!'
      ],
      // Wrap-up after the final photo finishes capturing
      doneReview: [
        'All done! Take a look at your photos!',
        'Awesome job! Check out your shots!',
        'You guys looked amazing! Take a peek!'
      ],
      doneSoloReview: [
        'Nailed it! Take a look at your photo!',
        'Looking awesome! Check out your shot!'
      ],
      doneFast: [
        'All done! Looking amazing!',
        'Awesome job! Your photos are ready!'
      ]
    },
    hype: {
      sample: [
        'It\u2019s party time! Strike your best pose!',
        'Work it! Give us your biggest smile!',
        'Lights, camera, action! Let\u2019s go!'
      ],
      snap: {
        solo: ['Work it!', 'Showtime!', 'Big pose!'],
        first: ['Showtime!', 'Let\u2019s go!', 'Party time!'],
        middle: ['Silly face!', 'Work it!', 'Vogue pose!'],
        penultimate: ['Two left!', 'Bring it!', 'Turn it up!'],
        last: ['Finale!', 'Go wild!', 'Last one!'],
        retake: ['Take two!', 'Nail it!', 'Round two!']
      },
      quick: {
        solo: ['Showtime! Big pose in', 'Work it! Smile in'],
        first: ['Party time! Pose in', 'Let\u2019s go! Big smile in'],
        middle: ['Silly face! Ready in', 'Vogue pose! Ready in', 'Work it! Smile in'],
        halfway: ['Halfway! Silly face in', 'Switch it up! Ready in'],
        penultimate: ['Two left! Fierce pose in', 'Big energy! Ready in'],
        last: ['Finale! Go wild in', 'Last shot! Cheer in'],
        retake: ['Take two! Nail it in', 'Round two! Work it in']
      },
      med: {
        solo: [
          'Showtime! Give us a star pose in',
          'Work that camera! Big smile in',
          'Your moment! Strike a pose in'
        ],
        first: [
          'Party time! Strike pose one in',
          'Let\u2019s go! Give us huge smiles in',
          'Camera\u2019s ready! Bring it in'
        ],
        middle: [
          'Another one! Silly face in',
          'Work it! Strike a Vogue pose in',
          'Squeeze in close and smile in',
          'Switch it up! Peace signs in',
          'Love the vibes! Another pose in'
        ],
        halfway: [
          'Halfway! Show a funny face in',
          'Party energy! New pose in'
        ],
        penultimate: [
          'Two more! Dramatic pose in',
          'Almost done! Big energy in'
        ],
        last: [
          'Grand finale! Jump or cheer in',
          'Last shot! Go totally wild in',
          'Final pose! Give it all in'
        ],
        retake: [
          'Redemption shot! Nail it in',
          'Take two! Bring the energy in'
        ]
      },
      full: {
        solo: [
          'It\u2019s your moment! Red carpet pose in',
          'Lights, camera, action! Big smile in'
        ],
        first: [
          'Welcome to the party! Pose one in',
          'Lights, camera, action! Hot pose in'
        ],
        middle: [
          'Yasss! Another one, silly face in',
          'You guys are models! New pose in',
          'So good! Squeeze tight and smile in'
        ],
        halfway: [
          'Halfway done! Throw a peace sign in'
        ],
        penultimate: [
          'Only two left! Your boldest pose in'
        ],
        last: [
          'Grand finale! Go all out in',
          'Last photo! Cheer or go wild in'
        ],
        retake: [
          'Take two! Serve your best look in'
        ]
      },
      longIntro: {
        solo: ['Lights, camera! Celebrity pose!'],
        first: ['Party time! {total} shots, start strong!'],
        middle: ['On fire! Try a silly pose for shot {shot}!', 'Serve those looks! New pose next!'],
        halfway: ['Halfway there! Squeeze in super tight!'],
        penultimate: ['Just two more! Give your fiercest pose!'],
        last: ['Grand finale! Make this one wild!'],
        retake: ['Take two! Turn the energy all the way up!']
      },
      extIntro: {
        solo: ['You\u2019ve got {sec} seconds! Grab the coolest prop and strike a star pose!'],
        first: ['Party time! {sec} seconds on the clock for shot one of {total}. Grab props!'],
        middle: ['On fire! {sec} seconds to swap props and bring a wild pose for shot {shot}!'],
        halfway: ['Halfway through! {sec} seconds to mix it up for shot {shot} of {total}!'],
        penultimate: ['Two shots to go! {sec} seconds to set up something iconic!'],
        last: ['Grand finale! {sec} seconds to plan the ultimate last pose!'],
        retake: ['Round two! You\u2019ve got {sec} seconds to nail this look!']
      },
      midNudge: [
        'Almost showtime! Lock in those poses!',
        'Few seconds left! Bring the hype!'
      ],
      preThree: [
        'Work it! Smile in',
        'Eyes right here! Ready in',
        'Bring the energy in',
        'Hold that pose in'
      ],
      smile: ['Cheese!', 'Work it!', 'Big smile!', 'Fierce!', 'Slay!', 'Shine!', 'Say cheese!'],
      react: ['Iconic!', 'On fire!', 'Obsessed!', 'Model vibes!', 'Nailed it!', 'So good!', 'Yes!'],
      handoffNext: [
        'Iconic! Another one coming up, switch your pose!',
        'On fire! Get ready for a silly pose next!',
        'Love the energy! Next shot coming right up!'
      ],
      handoffLast: [
        'Obsessed! Grand finale coming up, go all out!',
        'You\u2019re on fire! Last shot next, make it wild!'
      ],
      handoffShortNext: ['Iconic! Switch it up!', 'On fire! Next pose!'],
      handoffShortLast: ['Iconic! Last shot next!', 'On fire! Grand finale!'],
      tapNext: [
        'Iconic! Tap Next to keep the party going!',
        'Model vibes! Tap Next for another shot!'
      ],
      tapLast: [
        'On fire! Tap Next for the grand finale!'
      ],
      doneReview: [
        'Boom! All done! Check out those iconic shots!',
        'Mic drop! Take a look at your awesome photos!'
      ],
      doneSoloReview: [
        'Nailed it! Check out that star shot!'
      ],
      doneFast: [
        'Boom! You guys crushed it!',
        'Iconic session! Your photos are ready!'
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
        'Tara na! Mag-ready at ngumiti!',
        'Isa pa! Ipakita ang best pose ninyo!',
        'Ang ganda! Tingin na sa camera!'
      ],
      snap: {
        solo: ['Handa na!', 'Pose na!', 'Ngiti na!'],
        first: ['Tara na!', 'Handa na!', 'Game na!'],
        middle: ['Isa pa!', 'Next pose!', 'Iba naman!'],
        penultimate: ['Dalawa pa!', 'Next pose!', 'Ngiti pa!'],
        last: ['Last one!', 'Huli na!', 'Best pose!'],
        retake: ['Take two!', 'Ulit pa!', 'Isa pa!']
      },
      quick: {
        solo: ['Handa na! Ngiti sa', 'Best pose! Handa sa'],
        first: ['Tara na! Ngiti sa', 'Game na! Ngiti sa'],
        middle: ['Isa pa! Ngiti sa', 'Next pose! Handa sa', 'Iba naman! Ngiti sa'],
        halfway: ['Kalahati na! Ngiti sa', 'Isa pa! Ngiti sa'],
        penultimate: ['Dalawa pa! Ngiti sa', 'Malapit na! Ngiti sa'],
        last: ['Last one! Ngiti sa', 'Huling shot! Ngiti sa'],
        retake: ['Take two! Ngiti sa', 'Ulitin natin sa']
      },
      med: {
        solo: [
          'Handa na! Mag-pose at ngumiti sa',
          'Bonggang shot! Ngumiti sa',
          'Tingin sa camera! Big smile sa'
        ],
        first: [
          'Tara na! Unang pose, ngumiti sa',
          'Game na! Tingin sa camera sa',
          'Simulan na! Ngumiti sa'
        ],
        middle: [
          'Isa pa! Mag-ready at ngumiti sa',
          'Ang ganda! Ibang pose naman sa',
          'Galing! Next pose, ngumiti sa',
          'Bongga! Isa pang pose sa'
        ],
        halfway: [
          'Kalahati na! Ibang pose sa',
          'Ang gaganda! Isa pa, ngumiti sa'
        ],
        penultimate: [
          'Dalawa na lang! Mag-pose sa',
          'Malapit na! Isa pang shot sa'
        ],
        last: [
          'Last one na! Bigay todo sa',
          'Huling shot! Big smile sa',
          'Last photo! Best pose ninyo sa'
        ],
        retake: [
          'Take two! Mag-ready at ngumiti sa',
          'Ulitin natin! Best pose sa'
        ]
      },
      full: {
        solo: [
          'Welcome sa booth! Tingin at ngumiti sa',
          'Super gandang shot! Ihanda ang ngiti sa'
        ],
        first: [
          'Welcome! Unang pose, ngumiti sa',
          'Game na tayo! Tingin sa camera sa'
        ],
        middle: [
          'Ang ganda! Isa pa, mag-ready at ngumiti sa',
          'Pak na pak! Magpalit ng pose sa',
          'Galing! Susunod na pose, ngumiti sa'
        ],
        halfway: [
          'Kalahati na! Ibang pose, ngumiti sa'
        ],
        penultimate: [
          'Dalawang shot na lang! Ngumiti sa'
        ],
        last: [
          'Huling shot na ito! Bigay todo sa',
          'Last photo na! Pinaka-best na pose sa'
        ],
        retake: [
          'Walang problema! Ulitin natin sa'
        ]
      },
      longIntro: {
        solo: ['Welcome! Pumwesto para sa shot!'],
        first: ['Welcome! May {total} shots tayo, game na!'],
        middle: ['Ang ganda! Bagong pose para sa shot {shot}!', 'Galing! Magpalit ng pose ngayon!'],
        halfway: ['Kalahati na! Ibang style naman!'],
        penultimate: ['Dalawa na lang! Masayang pose naman!'],
        last: ['Huling shot na! Bigay todo ang best pose!'],
        retake: ['Take two! Pumwesto ulit, galingan!']
      },
      extIntro: {
        solo: ['May {sec} seconds kayo! Kumuha ng props at pumwesto!'],
        first: ['Welcome! May {sec} seconds para sa unang shot ng {total}. Kumuha ng props!'],
        middle: ['Ang ganda! May {sec} seconds para magpalit ng props sa shot {shot} ng {total}!'],
        halfway: ['Kalahati na! {sec} seconds para sa bagong pose sa shot {shot} ng {total}!'],
        penultimate: ['Dalawa na lang! May {sec} seconds pa para mag-pose!'],
        last: ['Huling shot na! {sec} seconds para sa grand finale pose!'],
        retake: ['Take two! May {sec} seconds kayo para pumwesto ulit!']
      },
      midNudge: [
        'Malapit na! Ihanda na ang pose ninyo!',
        'Ilang segundo na lang, tingin na sa camera!'
      ],
      preThree: [
        'Mag-ready at ngumiti sa',
        'Tingin sa camera! Handa sa',
        'Hold that pose! Ngumiti sa'
      ],
      smile: ['Ngiti!', 'Cheese!', 'Big smile!', 'Pose!', 'Ganda!'],
      react: ['Ang ganda!', 'Pak na pak!', 'Galing!', 'Bagay!', 'Ang cute!', 'Ayos!'],
      handoffNext: [
        'Ang ganda! Isa pa, magpalit ng pose!',
        'Pak na pak! Next pose na, handa na!',
        'Galing! Susunod na shot, ready na!'
      ],
      handoffLast: [
        'Ang ganda! Last shot na next, bigay todo!',
        'Pak na pak! Huling photo na susunod, best pose!'
      ],
      handoffShortNext: ['Ang ganda! Isa pa!', 'Galing! Next pose!'],
      handoffShortLast: ['Ang ganda! Last one na!', 'Galing! Huling shot na!'],
      tapNext: [
        'Ang ganda! I-tap ang Next kapag ready na!',
        'Pak na pak! I-tap para sa susunod na pose!'
      ],
      tapLast: [
        'Galing! I-tap ang Next para sa huling shot!'
      ],
      doneReview: [
        'Tapos na! Tingnan ang mga shots ninyo!',
        'Ang gaganda ninyo! Silipin ang mga photos!'
      ],
      doneSoloReview: [
        'Galing! Tingnan ang photo ninyo!'
      ],
      doneFast: [
        'Tapos na! Ang gaganda ninyo!',
        'Ayos! Ready na ang mga photos ninyo!'
      ]
    },
    hype: {
      sample: [
        'Party time na! Ipakita ang best awra!',
        'Pak na pak! Bigay todo na ngiti!'
      ],
      snap: {
        solo: ['Labanan!', 'Awra na!', 'Bongga!'],
        first: ['Game na!', 'Awra na!', 'Tara na!'],
        middle: ['Wacky na!', 'Awra pa!', 'Isa pa!'],
        penultimate: ['Dalawa pa!', 'Todo na!', 'Hataw!'],
        last: ['Finale na!', 'Todo na!', 'Last one!'],
        retake: ['Take two!', 'Bawi na!', 'Awra ulit!']
      },
      quick: {
        solo: ['Showtime! Best awra sa', 'Model vibes! Ngiti sa'],
        first: ['Party time! Awra sa', 'Game na! Big smile sa'],
        middle: ['Wacky face! Handa sa', 'Fierce pose! Handa sa', 'Dikit-dikit! Ngiti sa'],
        halfway: ['Kalahati! Wacky na sa', 'Ibang awra! Handa sa'],
        penultimate: ['Dalawa pa! Fierce sa', 'Todo energy! Handa sa'],
        last: ['Finale! Todo bigay sa', 'Last shot! Hataw sa'],
        retake: ['Take two! Bawi tayo sa', 'Mas bongga! Awra sa']
      },
      med: {
        solo: [
          'Showtime! Ipakita ang best awra sa',
          'Model vibes! Bonggang ngiti sa'
        ],
        first: [
          'Party time! Unang awra sa',
          'Game na game! Big energy sa'
        ],
        middle: [
          'Isa pa! Wacky face naman sa',
          'Pak! Fierce pose naman sa',
          'Dikit-dikit na, ngumiti sa',
          'Hataw! Peace sign o wacky sa'
        ],
        halfway: [
          'Kalahati na! Wacky pose sa'
        ],
        penultimate: [
          'Dalawa na lang! Fierce pose sa'
        ],
        last: [
          'Grand finale! Todo bigay sa',
          'Last shot! Sigaw o talon sa'
        ],
        retake: [
          'Take two! Mas bonggang awra sa'
        ]
      },
      full: {
        solo: ['Spotlight sa inyo! Pinaka-bonggang awra sa'],
        first: ['Welcome sa party! Todo ngiti sa'],
        middle: ['Pak na pak! Wacky o fun pose sa'],
        halfway: ['Kalahati na! Dikit-dikit at wacky sa'],
        penultimate: ['Dalawa na lang! Fierce model pose sa'],
        last: ['Grand finale na! Bigay todo sa'],
        retake: ['Take two! Mas fierce na pose sa']
      },
      longIntro: {
        solo: ['Showtime! Pang-artista na pose!'],
        first: ['Party time! {total} shots, simulan natin!'],
        middle: ['Pak na pak! Wacky pose para sa shot {shot}!'],
        halfway: ['Kalahati na! Dikit-dikit na kayo!'],
        penultimate: ['Dalawa na lang! Fiercest pose ninyo!'],
        last: ['Grand finale! Todo bigay na ito!'],
        retake: ['Take two! Mas mataas na energy ngayon!']
      },
      extIntro: {
        solo: ['May {sec} seconds kayo! Kumuha ng props at mag-model pose!'],
        first: ['Party time! {sec} seconds para sa unang shot ng {total}, kumuha ng props!'],
        middle: ['Ang saya! {sec} seconds para magpalit ng props sa shot {shot} ng {total}!'],
        halfway: ['Kalahati na! {sec} seconds para sa wacky pose sa shot {shot} ng {total}!'],
        penultimate: ['Dalawa na lang! {sec} seconds para mag-plano ng bonggang pose!'],
        last: ['Grand finale! {sec} seconds para sa ultimate last pose!'],
        retake: ['Take two! {sec} seconds para mas bongga ang kuha!']
      },
      midNudge: ['Malapit na! Lock in na ang awra ninyo!'],
      preThree: ['Awra na! Ngumiti sa', 'Tingin sa camera! Handa sa', 'Todo energy sa'],
      smile: ['Pak!', 'Cheese!', 'Awra!', 'Big smile!', 'Bongga!'],
      react: ['Pak na pak!', 'Bongga!', 'Grabe ang ganda!', 'Model vibes!', 'Solid!'],
      handoffNext: [
        'Pak na pak! Isa pa, wacky naman next!',
        'Bongga! Magpalit ng pose, susunod na!'
      ],
      handoffLast: [
        'Grabe ang ganda! Grand finale na next, todo bigay!'
      ],
      handoffShortNext: ['Pak! Wacky naman!', 'Bongga! Next pose!'],
      handoffShortLast: ['Pak! Last shot na!', 'Bongga! Finale na!'],
      tapNext: ['Pak na pak! I-tap ang Next para sa susunod na shot!'],
      tapLast: ['Bongga! I-tap ang Next para sa grand finale!'],
      doneReview: ['Boom! Tapos na! Tingnan ang bonggang shots ninyo!'],
      doneSoloReview: ['Pak na pak! Tingnan ang star shot ninyo!'],
      doneFast: ['Boom! Ang gaganda ninyo! Ready na ang photos!']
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

// Character + punctuation weighted TTS duration estimate in ms (~16-17 chars/sec at 1.0x rate + 140ms onset + 110ms/pause)
function voiceHostEstimateMs(text, rate) {
  var s = String(text || '').trim();
  if (!s) return 0;
  var chars = s.replace(/\s+/g, '').length;
  var pauses = (s.match(/[!?,.;:]/g) || []).length;
  var r = Number(rate) > 0.5 ? Number(rate) : 1;
  return Math.round((140 + chars * 58 + pauses * 110) / r);
}

// Picks a line (anti-repeat) whose estimated spoken time fits inside windowMs; '' if none fits.
function voiceHostPickFit(bucketKey, list, vars, windowMs, rate) {
  if (!Array.isArray(list) || !list.length) return '';
  var fit = [], i, txt;
  for (i = 0; i < list.length; i++) {
    txt = voiceHostFormat(list[i], vars);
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
  if (kind === 'smile') return { rate: hype ? 1.06 : 1.04, pitch: hype ? 1.24 : 1.19 };
  if (kind === 'react' || kind === 'done') return { rate: hype ? 1.11 : 1.07, pitch: hype ? 1.17 : 1.13 };
  return { rate: hype ? 1.11 : 1.08, pitch: hype ? 1.15 : 1.10 };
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

// Plans all timed cues for a single shot countdown so dialogue fits naturally into totalSec without colliding with 3, 2, 1.
function voiceHostPlanShot(opts) {
  opts = opts || {};
  var lang = opts.lang === 'fil' ? 'fil' : 'en';
  var style = voiceHostCleanStyle(opts.style);
  var countMode = opts.countMode === 'all' ? 'all' : '3';
  var totalSec = Math.max(1, Number(opts.totalSec) || 5);
  var totalShots = Math.max(1, Number(opts.totalShots) || 1);
  var index = Math.max(0, Number(opts.index) || 0);
  var retake = !!opts.retake;
  var langPack = VOICE_HOST_LINES[lang] || VOICE_HOST_LINES.en;

  if (style === 'classic') {
    var cl = langPack.classic;
    var hasRoom = countMode !== 'all' && totalSec >= 5;
    return {
      style: 'classic',
      lang: lang,
      role: voiceHostShotRole(index, totalShots, retake),
      intro: hasRoom ? { text: index > 0 && !retake ? cl.next[0] : cl.ready[0], prosody: { rate: 1, pitch: 1 }, delayMs: 0 } : null,
      mid: null,
      preThree: null,
      smile: { text: cl.smile[0], prosody: { rate: 1, pitch: 1 } }
    };
  }

  var bank = langPack[style] || langPack.lively;
  var role = voiceHostShotRole(index, totalShots, retake);
  var vars = { shot: index + 1, total: totalShots, left: Math.max(1, totalShots - index), sec: Math.round(totalSec) };
  var introProsody = voiceHostProsody(style, 'intro');
  var smileText = voiceHostPick(lang + ':' + style + ':smile', bank.smile);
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

  // Time available in ms before "Three!" fires at left = 3000 + VOICE_HOST_LEAD_MS
  var totalMs = totalSec * 1000;
  var preThreeWindowMs = totalMs - (3000 + VOICE_HOST_LEAD_MS);

  if (preThreeWindowMs < 700) {
    // 2s–3.5s: no room before "Three!" (between-shot handoff covers it cleanly!)
    return plan;
  }

  // Single-beat tiers (4.0s – 6.5s): pick a line whose estimated speaking duration fits cleanly before "Three!".
  if (preThreeWindowMs < 3600) {
    var tiers = preThreeWindowMs >= 2600 ? ['full', 'med', 'quick', 'snap']
      : (preThreeWindowMs >= 1650 ? ['med', 'quick', 'snap']
        : (preThreeWindowMs >= 1150 ? ['quick', 'snap'] : ['snap']));
    var fitWindow = preThreeWindowMs - 70;   // brief breath before "Three!"
    for (var ti = 0; ti < tiers.length; ti++) {
      var tierText = voiceHostPickFit(lang + ':' + style + ':' + tiers[ti] + ':' + role, voiceHostBucket(bank, tiers[ti], role), vars, fitWindow, introProsody.rate);
      if (!tierText) continue;
      var tierEst = voiceHostEstimateMs(tierText, introProsody.rate);
      var spare = fitWindow - tierEst;
      var tierDelay = spare > 360 ? Math.min(tiers[ti] === 'full' ? 550 : 420, Math.round((spare - 150) * 0.55)) : 0;
      plan.intro = { text: tierText, prosody: introProsody, delayMs: Math.max(0, tierDelay) };
      return plan;
    }
    return plan;
  }

  // >= 7.0s (3850ms+ before "Three!"): Two-beat host dialogue!
  // Beat 1 at t=0: complete standalone sentence (NEVER ends in "in"/"sa", so it never doubles up with Beat 2).
  // Beat 2 right before "Three!": crisp "Get ready to smile in" flowing directly into 3, 2, 1!
  var isExt = totalSec >= 10;
  var introGroup = isExt ? 'extIntro' : 'longIntro';
  var bridgeText = voiceHostPick(lang + ':' + style + ':preThree', bank.preThree);
  var bridgeEst = voiceHostEstimateMs(bridgeText, introProsody.rate);
  // Leave Beat 1 as much time as possible while letting Beat 2 finish ~100ms before "Three!"
  var bridgeLead = Math.max(1250, Math.min(1850, bridgeEst + 120));
  var preThreeAtMs = 3000 + VOICE_HOST_LEAD_MS + bridgeLead;
  var beat1AvailMs = totalMs - preThreeAtMs - 140;

  // Beat 1 must ONLY come from standalone sentence groups (extIntro / longIntro / snap) so it never ends with "in" before preThree.
  var beat1Groups = isExt ? ['extIntro', 'longIntro', 'snap'] : ['longIntro', 'snap'];
  var b1Text = '';
  for (var bi = 0; bi < beat1Groups.length && !b1Text; bi++) {
    b1Text = voiceHostPickFit(lang + ':' + style + ':' + beat1Groups[bi] + ':' + role, voiceHostBucket(bank, beat1Groups[bi], role), vars, beat1AvailMs, introProsody.rate);
  }
  if (b1Text && totalMs - preThreeAtMs >= 1650) {
    plan.intro = { text: b1Text, prosody: introProsody, delayMs: 0 };
    plan.preThree = { text: bridgeText, prosody: introProsody, atLeftMs: preThreeAtMs };
  } else {
    // Fallback to a single-beat full/med line if standalone Beat 1 + Beat 2 couldn't both fit cleanly
    var singleGroups = ['full', 'med', 'quick', 'snap'];
    for (var si = 0; si < singleGroups.length && !plan.intro; si++) {
      var stxt = voiceHostPickFit(lang + ':' + style + ':' + singleGroups[si] + ':' + role, voiceHostBucket(bank, singleGroups[si], role), vars, preThreeWindowMs - 70, introProsody.rate);
      if (stxt) plan.intro = { text: stxt, prosody: introProsody, delayMs: 0 };
    }
  }

  // Very long timers (>= 15s): add a friendly mid-countdown nudge well between Beat 1 and Beat 2
  if (totalSec >= 15 && plan.preThree && bank.midNudge && bank.midNudge.length) {
    var midAtLeft = Math.min(9500, Math.max(preThreeAtMs + 3200, Math.round(totalMs * 0.45)));
    if (totalMs - midAtLeft >= 4500 && midAtLeft - preThreeAtMs >= 3000) {
      plan.mid = {
        text: voiceHostPick(lang + ':' + style + ':midNudge', bank.midNudge),
        prosody: introProsody,
        atLeftMs: midAtLeft
      };
    }
  }
  return plan;
}

// Plans the optional spoken reaction / next-shot handoff during the pause between shots.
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

  // If the next shot's timer is too short for a pre-3 intro (< 4s) or counts every number,
  // deliver the upbeat handoff right here during the pause!
  var nextHasNoIntro = countMode === 'all' || nextTimerSec < 4;
  if (nextHasNoIntro) {
    if (pauseMs >= 2500) {
      var hKey = nextIsLast ? 'handoffLast' : 'handoffNext';
      return { text: voiceHostPick(lang + ':' + style + ':' + hKey, bank[hKey]), prosody: prosody };
    }
    if (pauseMs >= 1500) {
      var sKey = nextIsLast ? 'handoffShortLast' : 'handoffShortNext';
      return { text: voiceHostPick(lang + ':' + style + ':' + sKey, bank[sKey]), prosody: prosody };
    }
    return null;
  }

  // Next shot has its own pre-3 dialogue: keep between-shot reaction short and punchy
  if (pauseMs >= 1600) {
    return { text: voiceHostPick(lang + ':' + style + ':react', bank.react), prosody: prosody };
  }
  return null;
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
    t = Math.max(950, Math.min(2500, voiceHostEstimateMs(plan.intro.text, plan.intro.prosody.rate) + 140));
  }
  if (plan.preThree) {
    seq.push({ atMs: t, text: plan.preThree.text, prosody: plan.preThree.prosody });
    t += Math.max(1300, Math.min(1900, voiceHostEstimateMs(plan.preThree.text, plan.preThree.prosody.rate) + 120));
  }
  seq.push({ atMs: t, text: nums[3], prosody: voiceHostProsody(style, 'num', 3) });
  seq.push({ atMs: t + 1000, text: nums[2], prosody: voiceHostProsody(style, 'num', 2) });
  seq.push({ atMs: t + 2000, text: nums[1], prosody: voiceHostProsody(style, 'num', 1) });
  seq.push({ atMs: t + 3000, text: plan.smile.text, prosody: plan.smile.prosody });
  return seq;
}
