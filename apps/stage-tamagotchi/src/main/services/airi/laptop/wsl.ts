import process from 'node:process'

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { array, boolean, looseObject, nullish, object, parse, string } from 'valibot'

import { runCommand } from '../../../libs/run-command'
import { programDirectory } from './programs'

const README_LIMIT = 12_000

const projectSchema = looseObject({
  name: string(),
  kind: string(),
  url: string(),
  dir: string(),
  runtime: string(),
  on: boolean(),
  state: nullish(string()),
  detail: nullish(string()),
  group: nullish(string()),
  workers: nullish(array(looseObject({ name: string(), on: boolean(), state: string() }))),
})
const statusSchema = object({ projects: array(projectSchema) })

/** Runs a program in a Linux system. The arguments go to the program as they are. */
async function runInWsl(args: string[], timeoutMs = 20_000): Promise<string> {
  // Without this variable, wsl.exe writes its own messages in UTF-16.
  const result = await runCommand('wsl.exe', args, { env: { ...process.env, WSL_UTF8: '1' }, timeoutMs })
  if (result.code !== 0)
    throw new Error((result.stderr || result.stdout).trim().split('\n')[0] || `wsl.exe exited with code ${result.code}.`)
  return result.stdout
}

/** Reads the two system names from the settings of WSL Launch Manager. Other settings, for example passwords, stay unread. */
export function parseDistros(settings: string): { containers: string, projects: string } {
  const value = (key: string) => new RegExp(`^${key}\\s*=\\s*["']([^"']+)["']`, 'm').exec(settings)?.[1]
  return { containers: value('distro') ?? 'Ubuntu-24.04', projects: value('projects_distro') ?? 'devbox' }
}

async function readDistros() {
  const directory = programDirectory('WSL Launch Manager')
  return parseDistros(directory ? await readFile(join(directory, 'manager.toml'), 'utf8').catch(() => '') : '')
}

/** Lists the systems that run. This command never starts a system. */
async function readRunning(): Promise<string[]> {
  const output = await runInWsl(['-l', '--running', '-q']).catch(() => '')
  return output.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
}

async function readProjects(distro: string) {
  return parse(statusSchema, JSON.parse(await runInWsl(['-d', distro, '-u', 'root', '-e', 'devbox', 'status', '--json']))).projects
}

/** Reads the project list that WSL Launch Manager saved the last time. */
async function readSavedProjects() {
  const path = join(process.env.LOCALAPPDATA ?? '', 'WSLDockerManager', 'devbox-projects.json')
  return parse(array(projectSchema), JSON.parse(await readFile(path, 'utf8').catch(() => '[]')))
}

/** Reads the output of `docker ps` with one container on each line. */
export function parseContainers(output: string) {
  return output.split(/\r?\n/).filter(Boolean).map((line) => {
    const [name, state, status, ports] = line.split('|')
    return { name, on: state === 'running', status, ports }
  })
}

async function readContainers(distro: string) {
  return parseContainers(await runInWsl(['-d', distro, '-e', 'docker', 'ps', '-a', '--format', '{{.Names}}|{{.State}}|{{.Status}}|{{.Ports}}']))
}

/** Reads the systems, the projects, and the containers. A stopped system stays stopped. */
export async function readWsl() {
  const [distros, running] = await Promise.all([readDistros(), readRunning()])
  const projectsLive = running.includes(distros.projects)
  const containersLive = running.includes(distros.containers)
  const [projects, containers] = await Promise.all([
    projectsLive ? readProjects(distros.projects) : readSavedProjects(),
    containersLive ? readContainers(distros.containers) : [],
  ])
  return {
    runningSystems: running,
    projects: projects.map(project => ({
      name: project.name,
      on: projectsLive && project.on,
      state: projectsLive ? project.state : 'devbox is stopped',
      detail: project.detail || undefined,
      group: project.group || undefined,
      runtime: project.runtime || undefined,
      address: project.kind === 'none' ? undefined : project.url,
      workers: project.workers?.length ? project.workers.map(({ name, state }) => ({ name, state })) : undefined,
    })),
    containers: containersLive ? containers : `${distros.containers} is stopped, so no container runs.`,
  }
}

async function findProject(name: string) {
  const distro = (await readDistros()).projects
  const live = (await readRunning()).includes(distro)
  const projects = live ? await readProjects(distro) : await readSavedProjects()
  const project = projects.find(entry => entry.name.toLowerCase() === name.toLowerCase())
  if (!project)
    throw new Error(`There is no project with the name ${name}. The projects are: ${projects.map(entry => entry.name).join(', ')}.`)
  return { project, distro, live }
}

export async function findProjectAddress(name: string): Promise<{ address: string, on: boolean }> {
  const { project, live } = await findProject(name)
  if (project.kind === 'none')
    throw new Error(`${project.name} has no web page.`)
  return { address: project.url, on: live && project.on }
}

export async function readProjectReadme(name: string): Promise<string> {
  const { project, distro, live } = await findProject(name)
  if (!live)
    throw new Error(`${distro} is stopped. Start it in WSL Launch Manager first.`)
  const text = await runInWsl(['-d', distro, '-e', 'cat', `${project.dir}/README.md`]).catch(() => {
    throw new Error(`${project.name} has no README.md.`)
  })
  return text.length > README_LIMIT ? `${text.slice(0, README_LIMIT)}\n(The rest is not shown.)` : text
}

/**
 * Turns a project or a container on or off, after `confirm` allows it. Only a name from the live list reaches a command.
 */
export async function switchInWsl(input: { kind: 'project' | 'container', name: string, on: boolean }, confirm: (question: string) => Promise<boolean>): Promise<string> {
  const word = input.on ? 'on' : 'off'
  if (input.kind === 'project') {
    const { project, distro, live } = await findProject(input.name)
    if (!live)
      throw new Error(`${distro} is stopped. Start it in WSL Launch Manager first.`)
    if (project.on === input.on)
      return `${project.name} is already ${word}.`
    if (!await confirm(`Turn ${word} the project ${project.name}?`))
      return 'The user did not allow it.'
    await runInWsl(['-d', distro, '-u', 'root', '-e', 'devbox', word, project.name], 90_000)
    return `${project.name} is now ${word}. Its address is ${project.url}.`
  }
  const distro = (await readDistros()).containers
  if (!(await readRunning()).includes(distro))
    throw new Error(`${distro} is stopped. Start it in WSL Launch Manager first.`)
  const containers = await readContainers(distro)
  const container = containers.find(entry => entry.name === input.name)
  if (!container)
    throw new Error(`There is no container with the name ${input.name}. The containers are: ${containers.map(entry => entry.name).join(', ')}.`)
  if (container.on === input.on)
    return `${container.name} is already ${word}.`
  if (!await confirm(`Turn ${word} the container ${container.name}?`))
    return 'The user did not allow it.'
  await runInWsl(['-d', distro, '-e', 'docker', input.on ? 'start' : 'stop', container.name], 90_000)
  return `${container.name} is now ${word}.`
}
