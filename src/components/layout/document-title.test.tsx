import { create } from '@bufbuild/protobuf'
import { act, render } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it } from 'vitest'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { activeOrgAtom, activeProjectAtom } from '@/data/workspace.atoms'
import { DocumentTitle } from './document-title'

const org = create(OrgSchema, { id: 'org-a', displayName: 'Org A' })
const project = create(ProjectSchema, { id: 'p1', displayName: 'First' })

const mount = (path: string) => {
  const store = createStore()
  store.set(activeOrgAtom, org)
  store.set(activeProjectAtom, project)
  const { hook, navigate } = memoryLocation({ path })
  const { unmount } = render(
    <Provider store={store}>
      <Router hook={hook}>
        <DocumentTitle />
      </Router>
    </Provider>,
  )
  return { store, navigate, unmount }
}

// What index.html ships.
beforeEach(() => {
  document.title = 'Pug'
})

describe('the tab title', () => {
  it('names the project, then its org, then the page', () => {
    mount('/p/p1/insights')

    expect(document.title).toBe('First · Org A · Insights · Pug')
  })

  it.each(['First', 'FIRST', ' first '])('shows the project name once when its org is named %j', displayName => {
    const { store } = mount('/p/p1/insights')

    act(() => store.set(activeOrgAtom, { ...org, displayName }))

    expect(document.title).toBe('First · Insights · Pug')
  })

  // A profile's ID is often an end-user's email, which has no place in browser history.
  it('names a page inside a section after the section', () => {
    mount('/p/p1/profiles/u1/sessions/s1')

    expect(document.title).toBe('First · Org A · Profiles · Pug')
  })

  // `constructor` is on every object's prototype, where a plain `in` lookup would find a function.
  it('leaves out a page it has no name for', () => {
    mount('/p/p1/constructor')

    expect(document.title).toBe('First · Org A · Pug')
  })

  // ProjectSync keeps the previous project active while the one the URL names is "not found".
  it('names no project while the URL names another', () => {
    mount('/p/p9/overview')

    expect(document.title).toBe('Pug')
  })

  it('follows you from page to page', () => {
    const { navigate } = mount('/p/p1/insights')

    act(() => navigate('/p/p1/events'))

    expect(document.title).toBe('First · Org A · Events · Pug')
  })

  it('follows a rename of the project and of its org', () => {
    const { store } = mount('/p/p1/insights')

    act(() => store.set(activeProjectAtom, { ...project, displayName: 'Renamed' }))
    act(() => store.set(activeOrgAtom, { ...org, displayName: 'Org Renamed' }))

    expect(document.title).toBe('Renamed · Org Renamed · Insights · Pug')
  })

  // The server requires a name but takes one that is only spaces.
  it('drops a blank name rather than leave an empty slot', () => {
    const { store } = mount('/p/p1/insights')

    act(() => store.set(activeProjectAtom, { ...project, displayName: '  ' }))

    expect(document.title).toBe('Org A · Insights · Pug')
  })

  // Signup names both a new org and its first project `default`, which tells no two tabs apart.
  it('leaves out a project or org still called default', () => {
    const { store } = mount('/p/p1/insights')

    act(() => store.set(activeProjectAtom, { ...project, displayName: 'default' }))
    expect(document.title).toBe('Org A · Insights · Pug')

    act(() => store.set(activeOrgAtom, { ...org, displayName: ' Default ' }))
    expect(document.title).toBe('Insights · Pug')
  })

  it('says Pug once when the project or its org is named after it', () => {
    const { store } = mount('/p/p1/insights')

    act(() => store.set(activeOrgAtom, { ...org, displayName: 'pug' }))
    expect(document.title).toBe('First · Insights · Pug')

    act(() => store.set(activeProjectAtom, { ...project, displayName: ' Pug ' }))
    expect(document.title).toBe('Insights · Pug')

    act(() => store.set(activeOrgAtom, org))
    expect(document.title).toBe('Org A · Insights · Pug')
  })

  it('keeps a name that only starts with default', () => {
    const { store } = mount('/p/p1/insights')

    act(() => store.set(activeProjectAtom, { ...project, displayName: 'default-v2' }))

    expect(document.title).toBe('default-v2 · Org A · Insights · Pug')
  })

  it('puts Pug back when it unmounts', () => {
    const { unmount } = mount('/p/p1/insights')
    expect(document.title).toBe('First · Org A · Insights · Pug')

    unmount()

    expect(document.title).toBe('Pug')
  })
})
