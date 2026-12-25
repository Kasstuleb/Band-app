// An app with no signature at all will not start on a Mac with Apple's own chips.
// This gives it the free, local kind of signature ("ad hoc"). It is not Apple's
// approval: the first time, the Mac still asks its owner to allow the app.
const { execFileSync } = require('node:child_process')
const path = require('node:path')

exports.default = async function (context) {
  if (context.electronPlatformName !== 'darwin') return
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
}
