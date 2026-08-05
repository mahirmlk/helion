export type McpServerStatus = 'idle' | 'connecting' | 'connected' | 'closing' | 'error';

export type McpServerInfo = {
  name: string;
  version: string;
};

export type McpJsonSchema = {
  type: 'object';
  properties?: Record<string, unknown>;
  required?: string[];
  [key: string]: unknown;
};

export type McpToolDescriptor = {
  name: string;
  description: string;
  inputSchema: McpJsonSchema;
};

export type McpTextContent = { type: 'text'; text: string };
export type McpImageContent = { type: 'image'; data: string; mimeType: string };
export type McpAudioContent = { type: 'audio'; data: string; mimeType: string };
export type McpContent = McpTextContent | McpImageContent | McpAudioContent;

export type McpToolResult = {
  content: McpContent[];
  isError: boolean;
  structuredContent?: Record<string, unknown>;
};

export type McpEvent =
  | { type: 'status'; serverId: string; status: McpServerStatus }
  | { type: 'crash'; serverId: string; error: string }
  | { type: 'tools_changed'; serverId: string; tools: McpToolDescriptor[] };
