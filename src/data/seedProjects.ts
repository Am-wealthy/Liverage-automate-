import type { RoomProject } from '../types/studio';

export const SEED_PROJECTS: RoomProject[] = [
  {
    id: 'bachelor-loft',
    title: 'Minimalist Bachelor Loft',
    archetype: 'bachelor',
    subtitle: 'From a clean, bare starter apartment to a warm, balanced living room in 3 layers.',
    targetAudience: 'First-time renters & bachelor pad viewers',
    colorPalette: ['#2E3035', '#A9714E', '#E4DEC9', '#D99B26'],
    updatedAt: '2026-12-29T02:00:00Z',
    scenes: [
      {
        id: 'bach-0',
        title: 'Base Apartment',
        summary: 'Clean, well-proportioned sofa and walnut coffee table, yet visually cold and unanchored.',
        imageUrl: '/src/assets/images/bachelor_stage_0_1798538432892.jpg',
        imageAlt: 'Bare minimalist bachelor living room with charcoal sofa, walnut coffee table, and large left industrial window',
        introLine:
          'This bachelor living room already has clean furniture placement, but notice how cold and unfinished it feels. Let us point out the first three layers that will instantly ground the space.',
        applyTransitionNote:
          'Now watch the entire room shift once we apply the wool rug, warm floor lamp, and textured sofa layers together.',
        durationSec: 20,
        isBase: true,
        pointers: [
          {
            id: 'bp-rug',
            label: 'Unanchored Seating Zone',
            x: 50,
            y: 77,
            voiceoverLine:
              'First, look at the bare oak floor right beneath the coffee table. The sofa floats on its own. Bringing in a wide ivory-and-charcoal wool rug ties the seating into one deliberate island.',
            showOnRoom: true,
            item: {
              itemName: 'Woven Wool Area Rug',
              category: 'rug',
              materialNote: 'Ivory & charcoal flatweave · 8×10 ft',
              blendReason: 'Bridges the warm oak floorboards with the dark charcoal upholstery.',
              estimatedPrice: '$340',
              swatches: ['#E6E1D6', '#8B8780', '#383A3F'],
              previewCorner: 'top-right',
            },
          },
          {
            id: 'bp-lamp',
            label: 'Dark Back-Right Corner',
            x: 78,
            y: 55,
            voiceoverLine:
              'Next, the right side beside the sofa drops into flat shadow. An arched matte-black floor lamp adds sculptural height and bounces warm ambient glow against the plaster wall.',
            showOnRoom: true,
            item: {
              itemName: 'Arched Brass-Inner Floor Lamp',
              category: 'lamp',
              materialNote: 'Matte black steel · Warm brass shade',
              blendReason: 'Echoes the black window frames while softening the cool afternoon light.',
              estimatedPrice: '$220',
              swatches: ['#1E1F22', '#C89B3C', '#EFE6D5'],
              previewCorner: 'top-left',
            },
          },
          {
            id: 'bp-pillows',
            label: 'Flat Sofa Silhouette',
            x: 44,
            y: 65,
            voiceoverLine:
              'Finally, the sofa cushions look rigid without contrast. Layering two linen and muted-rust pillows plus a chunky knit throw adds tactile warmth you can see right from the doorway.',
            showOnRoom: true,
            item: {
              itemName: 'Linen Pillows & Knit Throw',
              category: 'pillows',
              materialNote: 'Muted rust, oatmeal linen, charcoal knit',
              blendReason: 'Pulls warm amber tones straight from the oak floor onto eye level.',
              estimatedPrice: '$115',
              swatches: ['#9E654A', '#CFC3B4', '#4B4E52'],
              previewCorner: 'top-right',
            },
          },
        ],
      },
      {
        id: 'bach-1',
        title: 'Grounded & Lit',
        summary: 'The rug, warm lamp, and soft textiles are in place—now we balance the upper wall and corners.',
        imageUrl: '/src/assets/images/bachelor_stage_1_1798538433863.jpg',
        imageAlt: 'Bachelor living room after adding woven area rug, throw pillows, knit blanket, and arched floor lamp',
        introLine:
          'What a difference already—the floor feels grounded and the lamp warms up the plaster. Now look at the upper half of the room: the wall above the sofa and the left window corner still need height.',
        applyTransitionNote:
          'Let us apply the triptych art, styled coffee table tray, and tall fiddle-leaf fig tree to balance the whole frame.',
        durationSec: 20,
        pointers: [
          {
            id: 'bp-art',
            label: 'Bare Wall Above Sofa',
            x: 50,
            y: 35,
            voiceoverLine:
              'Right above the backrest sits a huge empty rectangle. A balanced triptych in natural oak frames draws the eye up and anchors the sofa to the wall height.',
            showOnRoom: true,
            item: {
              itemName: 'Oak-Framed Abstract Triptych',
              category: 'art',
              materialNote: 'Set of 3 · 24×36 in · Natural oak',
              blendReason: 'Repeats both the charcoal fabric tone and warm wood undertones.',
              estimatedPrice: '$260',
              swatches: ['#C8A47E', '#2A2C30', '#E8E3DC'],
              previewCorner: 'top-right',
            },
          },
          {
            id: 'bp-tray',
            label: 'Empty Coffee Table Top',
            x: 50,
            y: 74,
            voiceoverLine:
              'A clean coffee table shouldn’t feel vacant. Grouping one matte ceramic tray, a design book, and an amber glass candle creates intentional structure without clutter.',
            showOnRoom: true,
            item: {
              itemName: 'Ceramic Tray & Amber Candle',
              category: 'table',
              materialNote: 'Stoneware tray · Linen hardcover · Amber glass',
              blendReason: 'Adds a tight focal cluster and echoes the warm light from the floor lamp.',
              estimatedPrice: '$78',
              swatches: ['#DDD7CE', '#9A632F', '#4F392A'],
              previewCorner: 'top-left',
            },
          },
          {
            id: 'bp-plant',
            label: 'Stark Left Corner',
            x: 26,
            y: 56,
            voiceoverLine:
              'Every straight architectural corner begs for organic motion. Placing a tall fiddle-leaf fig beside the industrial window catches real daylight and breathes life into the room.',
            showOnRoom: true,
            item: {
              itemName: 'Fiddle-Leaf Fig in Stoneware',
              category: 'plant',
              materialNote: '6 ft indoor tree · Matte charcoal planter',
              blendReason: 'Deep foliage green breaks up the neutral grey-and-wood symmetry.',
              estimatedPrice: '$165',
              swatches: ['#3E5C3A', '#2F3134', '#8A735B'],
              previewCorner: 'top-right',
            },
          },
        ],
      },
      {
        id: 'bach-2',
        title: 'Art & Greenery Angle',
        summary: 'Close-in composition showing how the triptych, tray styling, and foliage work together.',
        imageUrl: '/src/assets/images/bachelor_stage_2_1798538434375.jpg',
        imageAlt: 'Angled view of bachelor living room with triptych art, fiddle-leaf fig tree, and styled ceramic coffee table tray',
        introLine:
          'Stepping slightly off-axis shows how the oak frames, fig leaves, and coffee table tray reinforce each other. Just two finishing touches remain to make it feel truly magazine-ready.',
        applyTransitionNote:
          'Now let us apply the floor-to-ceiling curtains and walnut sideboard for the complete golden-hour reveal.',
        durationSec: 16,
        pointers: [
          {
            id: 'bp-curtains',
            label: 'Hard Black Window Edge',
            x: 18,
            y: 30,
            voiceoverLine:
              'Those black steel mullions look sharp, yet slightly harsh alone. Framing the window with ceiling-height linen curtains immediately raises the perceived ceiling height.',
            showOnRoom: true,
            item: {
              itemName: 'Floor-to-Ceiling Linen Curtains',
              category: 'curtains',
              materialNote: 'Warm stone sheer linen · Black rod',
              blendReason: 'Filters afternoon sunlight into a soft golden wash across the plaster.',
              estimatedPrice: '$190',
              swatches: ['#C8BBAA', '#E7DFD2', '#26272A'],
              previewCorner: 'top-right',
            },
          },
          {
            id: 'bp-sideboard',
            label: 'Open Right Wall Span',
            x: 86,
            y: 66,
            voiceoverLine:
              'To finish the right edge of the frame, tuck in a slim walnut sideboard with a travertine lamp and trailing pothos so the room feels curated from edge to edge.',
            showOnRoom: true,
            item: {
              itemName: 'Low Walnut Sideboard & Lamp',
              category: 'sideboard',
              materialNote: 'Walnut veneer · Travertine accent lamp',
              blendReason: 'Matches the coffee table wood grain and balances the plant across the room.',
              estimatedPrice: '$540',
              swatches: ['#6B4930', '#DED6C8', '#4F6B46'],
              previewCorner: 'top-left',
            },
          },
        ],
      },
      {
        id: 'bach-3',
        title: 'Final Blended Reveal',
        summary: 'Warm golden light ties curtains, oak art, charcoal textiles, and greenery into one cohesive space.',
        imageUrl: '/src/assets/images/bachelor_stage_3_1798538435735.jpg',
        imageAlt: 'Finished styled bachelor living room with linen curtains, sideboard, glowing arched lamp, oak triptych, and golden sunlight',
        introLine:
          'And here is the completed room. Notice the three-color thread: matte black anchors the structure, walnut and oak warm the center, and linen softens every harsh edge.',
        applyTransitionNote: '',
        durationSec: 12,
        isFinal: true,
        pointers: [
          {
            id: 'bp-final-balance',
            label: 'Cohesive Golden Palette',
            x: 49,
            y: 44,
            voiceoverLine:
              'Every element now echoes at least one other piece—rust pillows connect to the amber art, black lamp metal mirrors the window frame, and linen curtains diffuse natural light across the entire room.',
            showOnRoom: true,
            item: {
              itemName: 'Unified Room Harmony',
              category: 'decor',
              materialNote: 'Charcoal · Walnut · Warm Stone · Brass',
              blendReason: 'Repeating 3–4 materials across corners makes a room feel intentional.',
              estimatedPrice: 'Complete',
              swatches: ['#2E3035', '#7C5338', '#C8B8A4', '#C9963A'],
              previewCorner: 'top-right',
            },
          },
        ],
      },
    ],
  },
  {
    id: 'spinster-bedroom',
    title: 'Calm Spinster Bedroom',
    archetype: 'spinster',
    subtitle: 'Turning a neat, pale-grey starter bedroom into a serene botanical sanctuary.',
    targetAudience: 'Solo apartment & calm bedroom makeover viewers',
    colorPalette: ['#8D9B87', '#E3DACB', '#B89B72', '#4F5559'],
    updatedAt: '2026-12-29T02:00:00Z',
    scenes: [
      {
        id: 'spin-0',
        title: 'Clean Starter Bedroom',
        summary: 'Tidy oatmeal platform bed and matching oak nightstands ready for softness and warmth.',
        imageUrl: '/src/assets/images/spinster_stage_0_1798538435872.jpg',
        imageAlt: 'Minimalist pale dove-grey starter bedroom with oatmeal platform bed, crisp white duvet, and oak nightstands',
        introLine:
          'This solo studio bedroom is spotless and well centered—yet the pale grey walls and bare floor make it feel like a hotel shell. Here is how to layer calm personality without adding clutter.',
        applyTransitionNote:
          'Watch how the whole room comes together once the rugs, ceramics, drapery, and botanical prints are blended in.',
        durationSec: 22,
        isBase: true,
        pointers: [
          {
            id: 'sp-art',
            label: 'Empty Wall Above Headboard',
            x: 50,
            y: 31,
            voiceoverLine:
              'Start with the eye-line anchor above the headboard. A single oversized oak-framed botanical diptych softens the cool dove-grey paint and frames the entire bed symmetrically.',
            showOnRoom: true,
            item: {
              itemName: 'Botanical Line-Art Diptych',
              category: 'art',
              materialNote: 'Natural oak frame · Textured cotton rag',
              blendReason: 'Echoes the warm oak nightstands while keeping visual breathing room.',
              estimatedPrice: '$185',
              swatches: ['#C2A27D', '#EAE6DE', '#5B6259'],
              previewCorner: 'top-right',
            },
          },
          {
            id: 'sp-lamp',
            label: 'Bare Nightstand Surfaces',
            x: 66,
            y: 56,
            voiceoverLine:
              'Overhead lighting kills bedroom warmth. Flanking the bed with two sculptural ceramic lamps and a bud vase of olive branches creates instant symmetry and gentle evening glow.',
            showOnRoom: true,
            item: {
              itemName: 'Ceramic Lamps & Olive Vase',
              category: 'lighting',
              materialNote: 'Warm stoneware · Linen drum shades',
              blendReason: 'Soft curved ceramic offsets the clean boxy geometry of the nightstands.',
              estimatedPrice: '$145',
              swatches: ['#DFD8CC', '#F2E7D3', '#5F7153'],
              previewCorner: 'top-left',
            },
          },
          {
            id: 'sp-bed',
            label: 'Flat White Bedding',
            x: 50,
            y: 66,
            voiceoverLine:
              'To soften the crisp white duvet, layer a muted-sage waffle throw across the foot of the bed and tuck in two warm sand lumbar pillows right in front of the sleeping pillows.',
            showOnRoom: true,
            item: {
              itemName: 'Sage Throw & Sand Pillows',
              category: 'pillows',
              materialNote: 'Washed cotton waffle · Raw linen',
              blendReason: 'Adds quiet color contrast that complements both ash wood and grey paint.',
              estimatedPrice: '$130',
              swatches: ['#8D9B87', '#D6C2A8', '#F4F3EF'],
              previewCorner: 'top-right',
            },
          },
          {
            id: 'sp-curtains',
            label: 'Exposed Casement Window',
            x: 86,
            y: 42,
            voiceoverLine:
              'Hanging floor-to-ceiling warm white linen curtains around the casement window removes the stark frame edge and gently filters morning daylight across the room.',
            showOnRoom: true,
            item: {
              itemName: 'Warm White Linen Curtains',
              category: 'curtains',
              materialNote: 'Sheer linen blend · Pinch-pleat hang',
              blendReason: 'Softens acoustics and connects the window wall to the ivory bedding.',
              estimatedPrice: '$175',
              swatches: ['#EFEAE1', '#DDD4C6', '#A6A7A3'],
              previewCorner: 'top-left',
            },
          },
        ],
      },
      {
        id: 'spin-1',
        title: 'Serene Styled Sanctuary',
        summary: 'Layered rugs, warm lamps, sage textiles, and soft drapery create an effortless solo retreat.',
        imageUrl: '/src/assets/images/spinster_stage_1_1798538436775.jpg',
        imageAlt: 'Finished styled minimalist bedroom with botanical diptych, warm ceramic bedside lamps, sage throw, layered rugs, and linen curtains',
        introLine:
          'Every single addition speaks the same quiet language. Warm ceramic lamps glow softly against the wainscoting, the geometric wool rug anchors the ash floor, and the muted sage throw links directly to the olive branches.',
        applyTransitionNote: '',
        durationSec: 12,
        isFinal: true,
        pointers: [
          {
            id: 'sp-final-rug',
            label: 'Layered Rug & Textile Harmony',
            x: 56,
            y: 88,
            voiceoverLine:
              'The subtle sage and sand geometry on the floor ties right back to the lumbar cushions and botanical line art, completing a peaceful room with zero visual noise.',
            showOnRoom: true,
            item: {
              itemName: 'Geometric Soft-Tone Wool Rug',
              category: 'rug',
              materialNote: 'Low-pile jute & wool blend · Ivory/sage',
              blendReason: 'Grounds the entire bedroom with warm texture underfoot.',
              estimatedPrice: '$390',
              swatches: ['#B49B7B', '#ECE7DE', '#96A08F'],
              previewCorner: 'top-right',
            },
          },
        ],
      },
    ],
  },
];
