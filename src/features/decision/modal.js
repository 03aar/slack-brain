const logger = require('../../services/logger');

async function openDecisionModal({ command, client, prefill = {} }) {
  try {
    await client.views.open({
      trigger_id: command.trigger_id,
      view: {
        type: 'modal',
        callback_id: 'decision_modal',
        private_metadata: JSON.stringify({
          channel_id: command.channel_id,
          channel_name: command.channel_name,
        }),
        title: { type: 'plain_text', text: 'Log a Decision' },
        submit: { type: 'plain_text', text: 'Log Decision' },
        close: { type: 'plain_text', text: 'Cancel' },
        blocks: [
          {
            type: 'input',
            block_id: 'title_block',
            element: {
              type: 'plain_text_input',
              action_id: 'title',
              placeholder: { type: 'plain_text', text: 'e.g., Adopt TypeScript for new services' },
              initial_value: prefill.title || '',
            },
            label: { type: 'plain_text', text: 'Decision Title' },
          },
          {
            type: 'input',
            block_id: 'description_block',
            element: {
              type: 'plain_text_input',
              action_id: 'description',
              multiline: true,
              placeholder: { type: 'plain_text', text: 'What was decided and any important details...' },
              initial_value: prefill.description || '',
            },
            label: { type: 'plain_text', text: 'Description' },
          },
          {
            type: 'input',
            block_id: 'alternatives_block',
            optional: true,
            element: {
              type: 'plain_text_input',
              action_id: 'alternatives',
              multiline: true,
              placeholder: { type: 'plain_text', text: 'What other options were considered...' },
              initial_value: prefill.alternatives || '',
            },
            label: { type: 'plain_text', text: 'Alternatives Considered' },
          },
          {
            type: 'input',
            block_id: 'reasoning_block',
            optional: true,
            element: {
              type: 'plain_text_input',
              action_id: 'reasoning',
              multiline: true,
              placeholder: { type: 'plain_text', text: 'Why was this option chosen...' },
              initial_value: prefill.reasoning || '',
            },
            label: { type: 'plain_text', text: 'Reasoning' },
          },
          {
            type: 'input',
            block_id: 'involved_block',
            optional: true,
            element: {
              type: 'multi_users_select',
              action_id: 'involved_users',
              placeholder: { type: 'plain_text', text: 'Select people involved' },
            },
            label: { type: 'plain_text', text: 'People Involved' },
          },
          {
            type: 'input',
            block_id: 'category_block',
            element: {
              type: 'static_select',
              action_id: 'category',
              options: [
                'Architecture', 'Product', 'Engineering', 'Design',
                'Process', 'Hiring', 'Strategy', 'Infrastructure', 'General',
              ].map((c) => ({
                text: { type: 'plain_text', text: c },
                value: c,
              })),
              initial_option: prefill.category ? {
                text: { type: 'plain_text', text: prefill.category },
                value: prefill.category,
              } : undefined,
            },
            label: { type: 'plain_text', text: 'Category' },
          },
          {
            type: 'input',
            block_id: 'impact_block',
            element: {
              type: 'static_select',
              action_id: 'impact_level',
              options: [
                { text: { type: 'plain_text', text: ':small_blue_diamond: Low' }, value: 'low' },
                { text: { type: 'plain_text', text: ':large_blue_diamond: Medium' }, value: 'medium' },
                { text: { type: 'plain_text', text: ':red_circle: High' }, value: 'high' },
                { text: { type: 'plain_text', text: ':rotating_light: Critical' }, value: 'critical' },
              ],
            },
            label: { type: 'plain_text', text: 'Impact Level' },
          },
        ],
      },
    });
  } catch (err) {
    logger.error('Error opening decision modal', { error: err.message });
  }
}

module.exports = { openDecisionModal };
