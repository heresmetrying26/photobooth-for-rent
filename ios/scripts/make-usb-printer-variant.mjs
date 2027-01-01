// Turns the iPad booth project into the "USB printer" build: the same app plus the driver that prints on a DNP RX1 by cable
// (ios/usbprinter). For a CI checkout or a spare copy only, like make-photoman-variant.mjs: in git the normal project stays as it
// is, because an app with a driver inside can't be installed with Sideloadly and a free Apple ID.
//   node ios/scripts/make-usb-printer-variant.mjs [path to the ios folder]
// Every edit must match the expected number of times, or the build stops.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(process.argv[2] || join(fileURLToPath(new URL('.', import.meta.url)), '..'));
const FILE = join(ROOT, 'photobooth4u.xcodeproj', 'project.pbxproj');
const APP_ID = 'com.photobooth4u.booth';
const DRIVER_ID = APP_ID + '.dnpdriver';      // a driver's id must start with its app's id

let s = readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n');
function edit(from, to, why, times = 1) {
  const hits = s.split(from).length - 1;
  if (hits !== times) { console.error('USB printer variant: expected ' + times + ' match(es) for ' + why + ', found ' + hits + '.'); process.exit(1); }
  s = s.split(from).join(to);
}
const before = (marker, text, why) => edit(marker, text + marker, why);

const id = n => '1D40A0012CE80001000000' + n;
const APP_TARGET = '500100012CE8000100000001', PROJECT = '900100012CE8000100000001';

// [name, type, build phase]
const appFiles = [
  ['DnpJob.swift', 'sourcecode.swift', 'Sources', '01', '11'],
  ['DnpUsbPrinter.swift', 'sourcecode.swift', 'Sources', '02', '12'],
  ['DnpUsbLink.c', 'sourcecode.c.c', 'Sources', '03', '13'],
  ['Settings.bundle', '"wrapper.plug-in"', 'Resources', '04', '14'],
];
const driverFiles = [
  ['DnpUsbDriver.iig', 'sourcecode.iig', 'Sources', '05', '15'],
  ['DnpUsbDriver.cpp', 'sourcecode.cpp.cpp', 'Sources', '06', '16'],
  ['DnpUsbUserClient.iig', 'sourcecode.iig', 'Sources', '07', '17'],
  ['DnpUsbUserClient.cpp', 'sourcecode.cpp.cpp', 'Sources', '08', '18'],
];
const DEXT = id('20'), DEXT_EMBED = id('21'), T = id('30');

const buildLine = ([name, , phase, ref, bf]) => `\t\t${id(bf)} /* ${name} in ${phase} */ = {isa = PBXBuildFile; fileRef = ${id(ref)} /* ${name} */; };\n`;
const phaseLine = ([name, , phase, , bf]) => `\t\t\t\t${id(bf)} /* ${name} in ${phase} */,\n`;
const refLine = folder => ([name, type, , ref]) => `\t\t${id(ref)} /* ${name} */ = {isa = PBXFileReference; lastKnownFileType = ${type}; name = ${name}; path = usbprinter/${folder}/${name}; sourceTree = SOURCE_ROOT; };\n`;

before('/* End PBXBuildFile section */', [...appFiles, ...driverFiles].map(buildLine).join('') +
  `\t\t${DEXT_EMBED} /* ${DRIVER_ID}.dext in Embed System Extensions */ = {isa = PBXBuildFile; fileRef = ${DEXT} /* ${DRIVER_ID}.dext */; settings = {ATTRIBUTES = (RemoveHeadersOnCopy, ); }; };\n`, 'the build files');
before('/* End PBXFileReference section */', appFiles.map(refLine('app')).join('') + driverFiles.map(refLine('driver')).join('') +
  `\t\t${DEXT} /* ${DRIVER_ID}.dext */ = {isa = PBXFileReference; explicitFileType = "wrapper.driver-extension"; includeInIndex = 0; path = "${DRIVER_ID}.dext"; sourceTree = BUILT_PRODUCTS_DIR; };\n`, 'the file list');

// The app: its extra files, the driver inside it, and the driver built first.
edit('\t\t\t\t100100012CE8000100000003 /* ViewController.swift in Sources */,\n',
  '\t\t\t\t100100012CE8000100000003 /* ViewController.swift in Sources */,\n' + appFiles.filter(f => f[2] === 'Sources').map(phaseLine).join(''), 'the app sources');
edit('\t\t\t\t100100012CE8000100000028 /* Assets.xcassets in Resources */,\n',
  '\t\t\t\t100100012CE8000100000028 /* Assets.xcassets in Resources */,\n' + appFiles.filter(f => f[2] === 'Resources').map(phaseLine).join(''), 'the app resources');
edit(`\t\t\t\t800100012CE8000100000001 /* Resources */,
\t\t\t);
\t\t\tbuildRules = (
\t\t\t);
\t\t\tdependencies = (
\t\t\t);`, `\t\t\t\t800100012CE8000100000001 /* Resources */,
\t\t\t\t${id('22')} /* Embed System Extensions */,
\t\t\t);
\t\t\tbuildRules = (
\t\t\t);
\t\t\tdependencies = (
\t\t\t\t${id('23')} /* PBXTargetDependency */,
\t\t\t);`, 'the app target');
edit('\t\t\t\t200100012CE8000100000000 /* photobooth4u.app */,\n', `\t\t\t\t200100012CE8000100000000 /* photobooth4u.app */,\n\t\t\t\t${DEXT} /* ${DRIVER_ID}.dext */,\n`, 'the products');

before('/* Begin PBXFrameworksBuildPhase section */', `/* Begin PBXContainerItemProxy section */
\t\t${id('24')} /* PBXContainerItemProxy */ = {
\t\t\tisa = PBXContainerItemProxy;
\t\t\tcontainerPortal = ${PROJECT} /* Project object */;
\t\t\tproxyType = 1;
\t\t\tremoteGlobalIDString = ${T};
\t\t\tremoteInfo = DnpPrinterDriver;
\t\t};
/* End PBXContainerItemProxy section */

/* Begin PBXCopyFilesBuildPhase section */
\t\t${id('22')} /* Embed System Extensions */ = {
\t\t\tisa = PBXCopyFilesBuildPhase;
\t\t\tbuildActionMask = 2147483647;
\t\t\tdstPath = "$(SYSTEM_EXTENSIONS_FOLDER_PATH)";
\t\t\tdstSubfolderSpec = 16;
\t\t\tfiles = (
\t\t\t\t${DEXT_EMBED} /* ${DRIVER_ID}.dext in Embed System Extensions */,
\t\t\t);
\t\t\tname = "Embed System Extensions";
\t\t\trunOnlyForDeploymentPostprocessing = 0;
\t\t};
/* End PBXCopyFilesBuildPhase section */

`, 'the embed step');

before('/* End PBXNativeTarget section */', `\t\t${T} /* DnpPrinterDriver */ = {
\t\t\tisa = PBXNativeTarget;
\t\t\tbuildConfigurationList = ${id('31')} /* Build configuration list for PBXNativeTarget "DnpPrinterDriver" */;
\t\t\tbuildPhases = (
\t\t\t\t${id('32')} /* Sources */,
\t\t\t);
\t\t\tbuildRules = (
\t\t\t);
\t\t\tdependencies = (
\t\t\t);
\t\t\tname = DnpPrinterDriver;
\t\t\tproductName = DnpPrinterDriver;
\t\t\tproductReference = ${DEXT} /* ${DRIVER_ID}.dext */;
\t\t\tproductType = "com.apple.product-type.driver-extension";
\t\t};
`, 'the driver target');
edit(`\t\t\t\t${APP_TARGET} /* photobooth4u */,\n`, `\t\t\t\t${APP_TARGET} /* photobooth4u */,\n\t\t\t\t${T} /* DnpPrinterDriver */,\n`, 'the target list');
before('/* End PBXSourcesBuildPhase section */', `\t\t${id('32')} /* Sources */ = {
\t\t\tisa = PBXSourcesBuildPhase;
\t\t\tbuildActionMask = 2147483647;
\t\t\tfiles = (
${driverFiles.map(phaseLine).join('')}\t\t\t);
\t\t\trunOnlyForDeploymentPostprocessing = 0;
\t\t};
`, 'the driver sources');
before('/* Begin XCBuildConfiguration section */', `/* Begin PBXTargetDependency section */
\t\t${id('23')} /* PBXTargetDependency */ = {
\t\t\tisa = PBXTargetDependency;
\t\t\ttarget = ${T} /* DnpPrinterDriver */;
\t\t\ttargetProxy = ${id('24')} /* PBXContainerItemProxy */;
\t\t};
/* End PBXTargetDependency section */

`, 'the dependency');

// App settings: iPadOS 16 (the first with USB drivers), the switch that turns the code on, and the right to talk to the driver.
const version = /MARKETING_VERSION = ([\d.]+);\n\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = com\.photobooth4u\.booth;/.exec(s);
const number = /CURRENT_PROJECT_VERSION = (\d+);\n\t\t\t\tGENERATE_INFOPLIST_FILE = NO;\n\t\t\t\tINFOPLIST_FILE = photobooth4u\/Info\.plist;/.exec(s);
if (!version || !number) { console.error('USB printer variant: could not read the app version.'); process.exit(1); }
edit(`\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = ${APP_ID};\n`, `\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = ${APP_ID};
\t\t\t\tCODE_SIGN_ENTITLEMENTS = usbprinter/app/App.entitlements;
\t\t\t\tIPHONEOS_DEPLOYMENT_TARGET = 16.0;
\t\t\t\tOTHER_LDFLAGS = (
\t\t\t\t\t"$(inherited)",
\t\t\t\t\t"-framework",
\t\t\t\t\tIOKit,
\t\t\t\t);
\t\t\t\tOTHER_SWIFT_FLAGS = "$(inherited) -DPB_USB_PRINTER";
\t\t\t\tSWIFT_OBJC_BRIDGING_HEADER = "usbprinter/app/UsbPrinter-Bridging-Header.h";
`, 'the app settings', 2);

const driverConfig = (key, name) => `\t\t${id(key)} /* ${name} */ = {
\t\t\tisa = XCBuildConfiguration;
\t\t\tbuildSettings = {
\t\t\t\tARCHS = arm64;
\t\t\t\tCODE_SIGN_ENTITLEMENTS = usbprinter/driver/Driver.entitlements;
\t\t\t\tCODE_SIGN_IDENTITY = "";
\t\t\t\tCODE_SIGN_STYLE = Manual;
\t\t\t\tCODE_SIGNING_ALLOWED = NO;
\t\t\t\tCODE_SIGNING_REQUIRED = NO;
\t\t\t\tCURRENT_PROJECT_VERSION = ${number[1]};
\t\t\t\tDRIVERKIT_DEPLOYMENT_TARGET = 21.0;
\t\t\t\tFRAMEWORK_SEARCH_PATHS = (
\t\t\t\t\t"$(inherited)",
\t\t\t\t\t"$(SDKROOT)/System/DriverKit/System/Library/Frameworks",
\t\t\t\t);
\t\t\t\tGENERATE_INFOPLIST_FILE = NO;
\t\t\t\tINFOPLIST_FILE = usbprinter/driver/Info.plist;
\t\t\t\tMARKETING_VERSION = ${version[1]};
\t\t\t\tOTHER_LDFLAGS = (
\t\t\t\t\t"$(inherited)",
\t\t\t\t\t"-framework",
\t\t\t\t\tDriverKit,
\t\t\t\t\t"-framework",
\t\t\t\t\tUSBDriverKit,
\t\t\t\t);
\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = ${DRIVER_ID};
\t\t\t\tPRODUCT_NAME = "$(PRODUCT_BUNDLE_IDENTIFIER)";
\t\t\t\tSDKROOT = driverkit;
\t\t\t\tSKIP_INSTALL = YES;
\t\t\t};
\t\t\tname = ${name};
\t\t};
`;
before('/* End XCBuildConfiguration section */', driverConfig('33', 'Debug') + driverConfig('34', 'Release'), 'the driver settings');
before('/* End XCConfigurationList section */', `\t\t${id('31')} /* Build configuration list for PBXNativeTarget "DnpPrinterDriver" */ = {
\t\t\tisa = XCConfigurationList;
\t\t\tbuildConfigurations = (
\t\t\t\t${id('33')} /* Debug */,
\t\t\t\t${id('34')} /* Release */,
\t\t\t);
\t\t\tdefaultConfigurationIsVisible = 0;
\t\t\tdefaultConfigurationName = Release;
\t\t};
`, 'the driver settings list');

writeFileSync(FILE, s);
console.log('USB printer build ready: ' + APP_ID + ' ' + version[1] + ' with ' + DRIVER_ID);
