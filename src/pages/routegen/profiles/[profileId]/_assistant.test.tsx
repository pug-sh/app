import { create, type JsonObject } from '@bufbuild/protobuf'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ActivityEventSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { AssistantName, assistantOf } from './_assistant'

const event = (kind: string, customProperties: JsonObject = {}, passive = false) =>
  create(ActivityEventSchema, { kind, customProperties, passive })

describe('assistantOf', () => {
  // Newest first, as the feed serves them.
  it.each([
    [
      'by the newest event that names it',
      [
        event('mcp_tool_called', { clientName: '' }),
        event('mcp_resource_read', { clientName: 'claude-ai' }),
        event('mcp_tool_called', { clientName: 'openai-mcp' }),
      ],
      { name: 'claude-ai' },
    ],
    // As the cards read a field: the camelCase spelling is it, unless that one is empty.
    [
      'by either spelling of its name',
      [
        event('mcp_tool_called', { clientName: '', client_name: 'Acme' }),
        event('mcp_tool_called', { clientName: 'claude-ai' }),
      ],
      { name: 'Acme' },
    ],
    [
      'by the camelCase spelling where both have a name',
      [event('mcp_tool_called', { clientName: 'claude-ai', client_name: 'Acme' })],
      { name: 'claude-ai' },
    ],
    ["without a name when it doesn't say", [event('mcp_prompt_used')], { name: '' }],
    [
      'whatever passive events came in between',
      [event('invoice_paid', {}, true), event('mcp_tool_called', { clientName: 'Acme' })],
      { name: 'Acme' },
    ],
  ])('tells an assistant %s', (_, events, expected) => {
    expect(assistantOf(events)).toEqual(expected)
  })

  it.each([
    // A site can hand its visit's id on to its MCP server, and it stays the visit that it is.
    ['a visit with calls in it', [event('mcp_tool_called', { clientName: 'Acme' }), event('page_view')]],
    ['a visit', [event('click'), event('page_view')]],
    // The list of sessions has the server's word, which goes by the name as it was sent.
    ['an event of their own that only looks like one', [event('MCP Tool Called', { clientName: 'Acme' })]],
    ['what only passive events are left of', [event('mcp_tools_listed', { clientName: 'Acme' }, true)]],
    ['nothing', []],
  ])('finds none in %s', (_, events) => {
    expect(assistantOf(events)).toBeUndefined()
  })
})

describe('AssistantName', () => {
  it.each([
    ['claude-ai', 'Claude'],
    ['claude-code', 'Claude Code'],
    ['openai-mcp', 'ChatGPT'],
    ['cursor-vscode', 'Cursor'],
    ['Claude', 'Claude'],
    ['Acme Assistant', 'Acme Assistant'],
  ])('calls %s %s, and has no page translator change it', (name, shown) => {
    render(<AssistantName name={name} />)
    expect(screen.getByText(shown).getAttribute('translate')).toBe('no')
  })

  it("has a word of ours for one that doesn't say its name", () => {
    render(<AssistantName name="" />)
    expect(screen.getByText('AI assistant').getAttribute('translate')).toBeNull()
  })
})
