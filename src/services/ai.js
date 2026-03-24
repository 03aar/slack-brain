const Anthropic = require('@anthropic-ai/sdk');
const config = require('../config');
const logger = require('./logger');

const client = new Anthropic({ apiKey: config.anthropic.apiKey });

const MODEL = 'claude-sonnet-4-6';
const MAX_TOKENS = 4096;

/**
 * Generate a summarized answer from search results for /ask
 */
async function summarizeAnswer(question, results) {
  const context = results.map((r, i) =>
    `[Result ${i + 1}] From #${r.channel_name} by @${r.user_name} (${r.timestamp}):\n${r.text}`
  ).join('\n\n---\n\n');

  const response = await client.messages.create({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    messages: [{
      role: 'user',
      content: `You are SlackBrain, an AI assistant that answers questions using Slack message history.

Question: ${question}

Here are the most relevant messages from the workspace:

${context}

Instructions:
- Provide a clear, concise answer to the question based on the messages above.
- Reference specific people and channels where relevant.
- If the messages don't fully answer the question, say what you found and what's missing.
- Include a confidence score (High/Medium/Low) based on how well the results match.
- Format your response for Slack (use *bold*, _italic_, and bullet points).
- Keep the answer under 500 words.`
    }],
  });

  return response.content[0].text;
}

/**
 * Analyze expertise signals for /who
 */
async function analyzeExpertise(topic, userMessages) {
  const context = userMessages.map((u) =>
    `@${u.user_name} (${u.message_count} messages):\n${u.sample_messages.join('\n')}`
  ).join('\n\n---\n\n');

  const response = await client.messages.create({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    messages: [{
      role: 'user',
      content: `You are SlackBrain's expert finder. Analyze these Slack messages to rank people by expertise on "${topic}".

${context}

For each person, evaluate:
1. Frequency and recency of discussing this topic
2. Whether they answered questions or asked them
3. Whether others thanked or referenced their knowledge
4. Whether they shared resources, links, or detailed explanations

Return a JSON array of up to 5 experts with this structure:
[{
  "user_name": "string",
  "confidence_score": 0.0-1.0,
  "expertise_summary": "2-3 sentence summary of their expertise",
  "key_signals": ["signal1", "signal2"]
}]

Return ONLY valid JSON, no other text.`
    }],
  });

  try {
    return JSON.parse(response.content[0].text);
  } catch {
    logger.error('Failed to parse expertise analysis response');
    return [];
  }
}

/**
 * Categorize and summarize captured knowledge for /tribal
 */
async function categorizeKnowledge(messageText, threadContext) {
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    messages: [{
      role: 'user',
      content: `You are SlackBrain's knowledge categorizer. A user marked this message as valuable knowledge.

Message:
${messageText}

Thread context:
${threadContext || 'No additional thread context'}

Generate a JSON object with:
{
  "title": "A clear, descriptive title for this knowledge item",
  "summary": "A standalone summary that captures the key information (2-4 sentences)",
  "category": "One of: Engineering, Product, Design, Operations, HR, Sales, Marketing, Finance, General",
  "knowledge_type": "One of: How-To, Explanation, Best Practice, Gotcha, Reference",
  "tags": ["tag1", "tag2", "tag3"],
  "key_takeaway": "One sentence capturing the most important point"
}

Return ONLY valid JSON, no other text.`
    }],
  });

  try {
    return JSON.parse(response.content[0].text);
  } catch {
    logger.error('Failed to parse knowledge categorization response');
    return {
      title: 'Captured Knowledge',
      summary: messageText.substring(0, 200),
      category: 'General',
      knowledge_type: 'Reference',
      tags: [],
      key_takeaway: messageText.substring(0, 100),
    };
  }
}

/**
 * Detect if a conversation has reached a decision point
 */
async function detectDecisionPoint(messages) {
  const context = messages.map((m) => `@${m.user_name}: ${m.text}`).join('\n');

  const response = await client.messages.create({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    messages: [{
      role: 'user',
      content: `Analyze this Slack conversation. Has a decision been made or is one being reached?

${context}

Return a JSON object:
{
  "is_decision": true/false,
  "confidence": 0.0-1.0,
  "suggested_title": "Decision title if applicable",
  "suggested_description": "What was decided",
  "alternatives_mentioned": ["alt1", "alt2"],
  "reasoning_captured": "Why this was decided"
}

Return ONLY valid JSON.`
    }],
  });

  try {
    return JSON.parse(response.content[0].text);
  } catch {
    return { is_decision: false, confidence: 0 };
  }
}

/**
 * Generate a channel briefing for /context
 */
async function generateBriefing(channelName, messages, members) {
  const messageContext = messages.map((m) =>
    `[${m.timestamp}] @${m.user_name}: ${m.text}`
  ).join('\n');

  const memberList = members.map((m) => `@${m.name} (${m.title || 'No title'})`).join(', ');

  const response = await client.messages.create({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    messages: [{
      role: 'user',
      content: `You are SlackBrain's briefing generator. Create a comprehensive briefing for a new team member joining #${channelName}.

Channel members: ${memberList}

Recent message history (chronological):
${messageContext}

Generate a structured briefing with these sections:
1. **Project Overview** - What this channel is about
2. **Key Decisions** - Important decisions made, with reasoning and alternatives considered
3. **Current Status** - Where things stand right now
4. **Team & Stakeholders** - Who's who and their apparent roles
5. **Communication Norms** - How the team communicates (frequency, formality, tools)
6. **Watch Out For** - Recurring issues, sensitivities, or gotchas
7. **Key Links & Resources** - Important links and documents shared
8. **Timeline** - Chronological summary of major events

Format for Slack using *bold*, _italic_, bullet points, and section headers.
Keep it comprehensive but scannable. Aim for 800-1200 words.`
    }],
  });

  return response.content[0].text;
}

/**
 * Generate personalized daily digest for /digest
 */
async function generateDigest(userName, userContext, messages) {
  const messageContext = messages.map((m) =>
    `[#${m.channel_name}] @${m.user_name}: ${m.text}`
  ).join('\n');

  const response = await client.messages.create({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    messages: [{
      role: 'user',
      content: `You are SlackBrain's digest generator. Create a personalized daily briefing for @${userName}.

User context:
- Active channels: ${userContext.active_channels.join(', ')}
- Topics of expertise: ${userContext.expertise_topics.join(', ')}
- Role: ${userContext.role || 'Unknown'}

Messages from the last 24 hours:
${messageContext}

Generate a digest organized into these sections:
1. **Decisions Made** - Decisions made in their channels (especially ones made in their absence)
2. **Needs Your Attention** - Questions in their expertise area, direct mentions, requests
3. **Action Items** - Tasks assigned to them or their team
4. **Key Updates** - Important updates in their active channels
5. **Trending Discussions** - Active threads and hot topics

For each item, include the channel and a brief summary with a link format: <#channel>.
Prioritize by relevance to this specific user.
Format for Slack. Keep it concise - aim for 300-500 words.
If a section has no items, omit it entirely.`
    }],
  });

  return response.content[0].text;
}

/**
 * Generate embeddings text representation for a message
 */
async function generateEmbeddingText(message) {
  // We use a condensed representation for embedding
  return `${message.channel_name || ''}: ${message.user_name || ''}: ${message.text || ''}`;
}

module.exports = {
  summarizeAnswer,
  analyzeExpertise,
  categorizeKnowledge,
  detectDecisionPoint,
  generateBriefing,
  generateDigest,
  generateEmbeddingText,
};
