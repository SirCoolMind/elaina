/** Everything that is specific to the Gene model. The names on the left are the names in the PMX file. */

/** One MMD unit in meters. */
export const SCALE = 0.08

export const META = {
  name: 'CG-CA Gene',
  version: '2.3 (VRM conversion)',
  authors: ['Nagoya Institute of Technology', 'Moonshot R&D Goal 1 Avatar Symbiotic Society'],
  copyrightInformation: 'CG-CA Gene (c) 2023 by Nagoya Institute of Technology, Moonshot R&D Goal 1 Avatar Symbiotic Society. Licensed under CC BY 4.0. Converted from MMD to VRM.',
  references: ['https://github.com/mmdagent-ex/gene'],
  licenseUrl: 'https://vrm.dev/licenses/1.0/',
  otherLicenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  avatarPermission: 'everyone',
  allowExcessivelyViolentUsage: false,
  allowExcessivelySexualUsage: false,
  commercialUsage: 'personalNonProfit',
  allowPoliticalOrReligiousUsage: false,
  allowAntisocialOrHateUsage: false,
  creditNotation: 'required',
  allowRedistribution: true,
  modification: 'allowModificationRedistribution',
}

/** PMX bone name to VRM humanoid bone name. */
export const HUMANOID = {
  下半身: 'hips',
  上半身: 'spine',
  上半身補: 'chest',
  上半身2: 'upperChest',
  首: 'neck',
  頭: 'head',
  左目: 'leftEye',
  右目: 'rightEye',
}

export const SIDES = [['左', 'left', 1], ['右', 'right', -1]]
export const FINGERS = [['人指', 'Index'], ['中指', 'Middle'], ['薬指', 'Ring'], ['小指', 'Little']]
for (const [prefix, side] of SIDES) {
  Object.assign(HUMANOID, {
    [`${prefix}肩`]: `${side}Shoulder`,
    [`${prefix}腕`]: `${side}UpperArm`,
    [`${prefix}ひじ`]: `${side}LowerArm`,
    [`${prefix}手首`]: `${side}Hand`,
    [`${prefix}足`]: `${side}UpperLeg`,
    [`${prefix}ひざ`]: `${side}LowerLeg`,
    [`${prefix}足首`]: `${side}Foot`,
    [`${prefix}つま先EX`]: `${side}Toes`,
    [`${prefix}親指０`]: `${side}ThumbMetacarpal`,
    [`${prefix}親指１`]: `${side}ThumbProximal`,
    [`${prefix}親指２`]: `${side}ThumbDistal`,
  })
  for (const [finger, name] of FINGERS) {
    HUMANOID[`${prefix}${finger}１`] = `${side}${name}Proximal`
    HUMANOID[`${prefix}${finger}２`] = `${side}${name}Intermediate`
    HUMANOID[`${prefix}${finger}３`] = `${side}${name}Distal`
  }
}

/** The hips of the PMX model turn at the waist. VRM needs them near the legs. */
export const HIPS_POSITION = [0, 10.9, -0.5]

/** Bones of the cape that point to the right elbow. MMD does this with inverse kinematics. */
export const CAPE_SHOULDER = '右腕xca'
export const CAPE_FRONT = '前クローク2_1xca'
export const CAPE_TARGET = '右ひじ'

/** Hair, the earring, the cape, and the hem of the jacket. The excluded bones only help the MMD physics. */
export const SWINGING = /^(?:イヤリング|前髪|右横髪|後髪|アホ毛|前クローク|横クローク|後クローク|すそ)(?!.*(?:錘|xc\+|xcIK|xca))/

/** The first pattern that matches a chain sets its spring values. `touches` names the collider groups. */
export const SPRINGS = [
  { bones: /^アホ毛/, stiffness: 2.5, dragForce: 0.4, gravityPower: 0, hitRadius: 0.004, touches: [] },
  { bones: /クローク/, stiffness: 1.6, dragForce: 0.55, gravityPower: 0.12, hitRadius: 0.012, touches: ['body', 'arms'] },
  { bones: /^すそ/, stiffness: 2, dragForce: 0.5, gravityPower: 0.05, hitRadius: 0.01, touches: [] },
  { bones: /^イヤリング/, stiffness: 0.4, dragForce: 0.3, gravityPower: 0.6, hitRadius: 0.004, touches: [] },
  { bones: /髪/, stiffness: 1.3, dragForce: 0.45, gravityPower: 0.08, hitRadius: 0.008, touches: ['head', 'body'] },
]

/** Body shapes in PMX units. `to` makes a capsule. A text point is the position of that bone. */
export const COLLIDERS = [
  { group: 'head', bone: '頭', from: [0, 18.3, 0], radius: 1.05 },
  { group: 'body', bone: '首', from: '首', to: '頭', radius: 0.38 },
  { group: 'body', bone: '上半身2', from: [-0.45, 14.6, -0.35], to: [0.45, 14.6, -0.35], radius: 0.85 },
  { group: 'body', bone: '上半身補', from: [-0.35, 12.9, -0.55], to: [0.35, 12.9, -0.55], radius: 0.8 },
  { group: 'arms', bone: '右腕', from: '右腕', to: '右ひじ', radius: 0.72 },
  { group: 'arms', bone: '左腕', from: '左腕', to: '左ひじ', radius: 0.45 },
]

/** The cape covers the right sleeve. This shape makes the sleeve smaller, so that it stays below the cape. */
export const PERMANENT_MORPHS = ['右袖縮小']

/** Each expression mixes morphs of the PMX model. */
export const PRESET_EXPRESSIONS = {
  neutral: {},
  happy: { 笑い: 0.45, にこり: 1, mouth_smile_geo_C: 0.5, 頬照り: 1 },
  angry: { 怒り: 1, eye_angry_geo_L: 1, eye_angry_geo_R: 1, mouth_angry_geo_C: 0.6 },
  sad: { 困る: 1, eye_sad_geo_L: 1, eye_sad_geo_R: 1, mouth_sad_geo_C: 1, HLなし: 0.6 },
  relaxed: { にこり: 0.6, にっこり: 0.7, 笑い: 0.25, 頬照り: 0.5 },
  surprised: { 上: 1, びっくり: 1, 瞳小: 0.35 },
  aa: { あ: 1 },
  ih: { い: 1 },
  ou: { う: 1 },
  ee: { え: 1 },
  oh: { お: 1 },
  blink: { eyeBlink: 1 },
  blinkLeft: { eyeBlinkLeft: 1 },
  blinkRight: { eyeBlinkRight: 1 },
}

export const CUSTOM_EXPRESSIONS = {
  think: { 真面目: 0.7, 上: 0.35, 結び: 0.7 },
}

/** Smiling eyes are already partly closed, so a blink must close them less. */
export const BLENDS_WITH_BLINK = ['happy']

const FABRIC = { shade: [0.8, 0.8, 0.88], shift: 0, outline: [0.12, 0.12, 0.14] }
const SKIN = { shade: [0.95, 0.84, 0.84], shift: 0.2, outline: [0.35, 0.2, 0.2] }
const FLAT = { shade: [1, 1, 1], shift: 0, outline: FABRIC.outline }

/** Materials without an entry are comic effects, for example spiral eyes. VRM cannot hide them, so they stay out. */
export const MATERIALS = {
  髪: { name: 'Hair', ...FABRIC, doubleSided: true },
  手肌: { name: 'Skin', ...SKIN },
  アンダー: { name: 'Bottoms', ...FABRIC },
  顔: { name: 'Face', ...SKIN },
  目: { name: 'Eyes', ...FLAT },
  トップス: { name: 'Tops', ...FABRIC, doubleSided: true },
  頬薄赤: { name: 'CheekTint', ...FABRIC, overlay: true },
  頬斜線: { name: 'CheekLines', ...FABRIC, overlay: true },
  頬照り: { name: 'Blush', ...FABRIC, overlay: true },
}
