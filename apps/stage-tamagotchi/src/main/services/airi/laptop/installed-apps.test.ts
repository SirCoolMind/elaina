import { describe, expect, it, vi } from 'vitest'

import { findApps, readInstalledApps } from './installed-apps'
import { queryPowerShell } from './vitals'

vi.mock('./vitals', () => ({ queryPowerShell: vi.fn() }))

const apps = ['Opera GX Browser', 'Google Chrome', 'Chrome Remote Desktop', 'Visual Studio', 'Visual Studio Code', 'Calculator'].map(name => ({ name, id: name }))
const names = (name: string) => findApps(apps, name).apps.map(app => app.name)

describe('installed apps', () => {
  it('finds an app by a part of its name', () => {
    expect(names('Opera GX')).toEqual(['Opera GX Browser'])
    expect(names('opera-gx')).toEqual(['Opera GX Browser'])
    expect(names('VS Code')).toEqual(['Visual Studio Code'])
    expect(names('calculator')).toEqual(['Calculator'])
  })

  it('prefers the exact name, and gives every match when the name is not clear', () => {
    expect(findApps(apps, 'visual studio')).toEqual({ apps: [{ name: 'Visual Studio', id: 'Visual Studio' }], exact: true })
    expect(findApps(apps, 'Opera GX').exact).toBe(false)
    expect(names('studio')).toEqual(['Visual Studio', 'Visual Studio Code'])
    expect(names('Photoshop')).toEqual([])
    expect(names('  ')).toEqual([])
  })

  it('leaves out programs that remove an app, web pages, and documents', async () => {
    vi.mocked(queryPowerShell).mockResolvedValue([
      { name: 'Notes', id: 'Example.Notes' },
      { name: 'Uninstall', id: 'C:\\Notes\\Uninstall.exe' },
      { name: 'UninstallNotes', id: 'x' },
      { name: 'Clean Notes', id: '{6D809377}\\Notes\\unins000.exe' },
      { name: 'Notes on the Web', id: 'https://example.com/' },
      { name: 'Notes Manual', id: '{6D809377}\\Notes\\manual.pdf' },
    ])
    expect(await readInstalledApps()).toEqual([{ name: 'Notes', id: 'Example.Notes' }])
  })
})
