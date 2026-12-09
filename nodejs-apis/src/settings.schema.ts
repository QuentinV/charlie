import { JSONSchema7 } from 'json-schema';

/**
 * The settings schema extends plain JSON Schema with UI-only keys (`tags`)
 * that the frontend uses to group the settings form. Declaring them here keeps
 * the typed literal valid instead of tripping JSONSchema7's excess-property
 * check on every entry.
 */
type SettingSchema = JSONSchema7 & {
    tags?: string[];
    properties?: { [key: string]: SettingSchema };
};

const schema: SettingSchema = {
    title: 'Feature Settings',
    type: 'object',
    properties: {
        'flow.agentic.enabled': {
            type: 'boolean',
            title: 'Enable agentic fallback flow',
            tags: ['Flow', 'AI'],
        },
        'router.enabled': {
            type: 'boolean',
            title: 'Enable the tool-calling router (FunctionGemma-270M)',
            description:
                'One fine-tuned 270M model answers every utterance with tool calls, replacing the rule-based intents. Off = the rules only.',
            tags: ['Flow', 'AI'],
        },
        'router.mode': {
            type: 'string',
            enum: ['shadow', 'active'],
            title: 'Router mode: shadow (log the decision, act on nothing) or active',
            description:
                'Shadow runs the router next to the rules and only records what it would have done, which is how a change of model or schema is evaluated before it drives the house.',
            tags: ['Flow', 'AI'],
        },
        'router.model': {
            type: 'string',
            title: 'Router model id served by the LLM router',
            description:
                'Folder name under llm/models (llm/README.md). Leave empty to use the LLM_ROUTER_MODEL default (functiongemma-270m).',
            tags: ['AI', 'restart'],
        },
        'auth.enabled': {
            type: 'boolean',
            title: 'Login and API token protection (managed in Security below)',
            readOnly: true,
            tags: ['Security'],
        },
        'auth.trustLan': {
            type: 'boolean',
            title: 'Treat the local network as signed in',
            description:
                'Requests from a private/LAN address skip the token gate for the data API, so devices and the LAN browser keep working when protection is on. Off = the local network also needs a token. Account and token management always require a sign-in.',
            tags: ['Security'],
        },
        'echos.menu.enabled': {
            type: 'boolean',
            title: 'Enable menu',
            tags: ['Echo'],
        },
        'echos.listen': {
            type: 'boolean',
            title: 'Turn on server to listen for echo device',
            tags: ['Echo', 'restart'],
        },
        'mqtt.enabled': {
            type: 'boolean',
            title: 'Turn on mqtt server',
            tags: ['mqtt', 'restart'],
        },
        'devices.providers.rotateIp.enabled': {
            type: 'boolean',
            title: 'Enable devices provider ip rotation',
            tags: ['Devices', 'restart'],
        },
        'experimental.devices.discovery.enabled': {
            type: 'boolean',
            title: 'Enable discovery of devices',
            tags: ['Devices', 'Experimental'],
        },
        'devices.providers.homeassistant.enabled': {
            type: 'boolean',
            title: 'Enable Home Assistant provider (background device layer)',
            tags: ['Devices', 'restart'],
        },
        'devices.providers.homeassistant.history': {
            type: 'boolean',
            title: 'Log Home Assistant device state history',
            tags: ['Devices'],
        },
        'devices.providers.homeassistant.community.enabled': {
            type: 'boolean',
            title: 'Enable Home Assistant community integrations (HACS-compatible)',
            tags: ['Devices', 'Experimental'],
        },
        'devices.providers.homeassistant.community.githubToken': {
            type: 'string',
            title: 'GitHub token used to browse community integrations (optional)',
            tags: ['Devices', 'Experimental'],
        },
        'musics.show': {
            type: 'boolean',
            title: 'Enable music assistant iframe',
            tags: ['Music'],
        },
        'music.assistant.url': {
            type: 'string',
            title: 'URL music assistant',
            tags: ['Music'],
        },
        'music.assistant.apikey': {
            type: 'string',
            title: 'Music assistant api key',
            tags: ['Music'],
        },
        'music.assitant.playername': {
            type: 'string',
            title: 'Music assistant default playername',
            tags: ['Music'],
        },
        'music.sendspin.url': {
            type: 'string',
            title: 'Sendspin agent url',
            tags: ['Music'],
        },
        'experimental.ai.ask.show': {
            type: 'boolean',
            title: 'Enable AI chat',
            tags: ['AI', 'Experimental'],
        },
        'devices.providers.weather.enabled': {
            type: 'boolean',
            title: 'Enable weather device (one Météo sensor, all metrics)',
            tags: ['Weather', 'restart'],
        },
        'weather.latitude': {
            type: 'number',
            title: 'Home latitude used for weather questions',
            tags: ['Weather'],
        },
        'weather.longitude': {
            type: 'number',
            title: 'Home longitude used for weather questions',
            tags: ['Weather'],
        },
        'memory.maxFacts': {
            type: 'number',
            title: 'Maximum number of facts kept per user',
            tags: ['AI', 'Memory'],
        },
        'memory.maxTopics': {
            type: 'number',
            title: 'Maximum number of topics kept per user',
            tags: ['AI', 'Memory'],
        },
        'memory.promptMaxChars': {
            type: 'number',
            title: 'Maximum characters of memory injected in the LLM prompt',
            tags: ['AI', 'Memory'],
        },
        'memory.contextTtlMs': {
            type: 'number',
            title: 'Conversation context time-to-live (ms)',
            tags: ['AI', 'Memory'],
        },
        'shopping.enabled': {
            type: 'boolean',
            title: 'Enable the shopping list (voice, chat and Shopping tab)',
            tags: ['Shopping'],
        },
        'shopping.restructureDelayMs': {
            type: 'number',
            title: 'Delay before the shopping list is restructured (ms)',
            description:
                'How long Charlie waits after the last added item before turning the raw requests into a structured list.',
            tags: ['Shopping'],
        },
        'vision.enabled': {
            type: 'boolean',
            title: 'Enable the vision module (scan a document and have it read)',
            tags: ['Vision'],
        },
        'vision.keepScans': {
            type: 'number',
            title: 'Number of scanned documents kept (images on disk)',
            description:
                'Older scans and their images are deleted above this count. The extracted data of the recent ones stays readable meanwhile.',
            tags: ['Vision'],
        },
        'vision.maxImageMb': {
            type: 'number',
            title: 'Largest accepted scan image (MB)',
            tags: ['Vision'],
        },
        'vision.maxImageSide': {
            type: 'number',
            title: 'Largest side of a photo sent to the model (px)',
            description:
                'A photo is downscaled to this longest side before the vision model reads it. A larger side reads small text better but costs image tokens (the model has a fixed context); see llm/presets/charlie.ini.',
            tags: ['Vision'],
        },
    },
};

export default schema;
