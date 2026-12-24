// Temporary developer add-on installed over Scaffold's private debugger connection.
// Only the process launched with this run's environment can acknowledge or quit.
function install() {}
function uninstall() {}
function shutdown() {}

async function startup() {
  const dir = Services.env.get('MDBC_RUN_DIR')
  const token = Services.env.get('MDBC_RUN_TOKEN')
  if (!dir || !token) throw new Error('Missing development run identity')
  const request = await IOUtils.readJSON(PathUtils.join(dir, 'request.json'))
  const profile = Services.dirsvc.get('ProfD', Components.interfaces.nsIFile)
  const expected = Zotero.File.pathToFile(request.profile)
  if (request.token !== token || !profile.equals(expected)) throw new Error('Wrong Zotero run or profile')

  const pid = Services.appinfo.processID
  if (request.quit === pid) {
    Zotero.Utilities.Internal.quit(false)
  } else {
    await IOUtils.writeJSON(
      PathUtils.join(dir, 'instance.json'),
      { token, pid },
      {
        tmpPath: PathUtils.join(dir, 'instance.tmp'),
      },
    )
  }
}
