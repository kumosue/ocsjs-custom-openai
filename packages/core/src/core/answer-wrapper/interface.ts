/** 题目答案 */
export interface Result {
	question: string;
	answer: string;
	extra_data?: object;
}

/** 多题库并发调度策略：all=全量并发汇总，race=极速竞速抢答（首个有效答案即返回），fallback=按序分级兜底 */
export type AnswererScheduleStrategy = 'all' | 'race' | 'fallback';

/** 题库查询信息 */
export interface SearchInformation {
	results: Result[];
	name: string;
	url?: string;
	/** 主页 */
	homepage?: string;
	/** 题库图标：emoji/短文本或 HTTP/HTTPS 图片地址 */
	icon?: string;
	/** 请求响应内容 */
	response?: any;
	/** 请求发起内容 */
	data?: any;
	/** 错误数据 */
	error?: string;
	/** 题库级附加数据（由 handler 以 { list, extra } 形式返回） */
	// eslint-disable-next-line no-use-before-define
	extra?: SearchInformationExtra;
}

/** 功能区渲染位置 */
export type ExtraFeaturePlacement = 'search-result' | 'answerer-list';

/** 只读控件动作：仅允许安全外部链接 */
export type ExtraFeatureAction = {
	kind: 'link';
	url: string;
};

/** 第二版只读控件（渲染前经固定白名单 schema 校验） */
export type SearchExtraFeature =
	| {
			type: 'text';
			label?: string;
			text: string;
			color?: string;
			tooltip?: string;
			placement?: ExtraFeaturePlacement[];
	  }
	| {
			type: 'progress';
			value: number;
			/** 最大值，默认 100 */
			max?: number;
			color?: string;
			width?: number;
			tooltip?: string;
			placement?: ExtraFeaturePlacement[];
	  }
	| {
			type: 'alert';
			level: 'success' | 'info' | 'warn' | 'error';
			text: string;
			tooltip?: string;
			placement?: ExtraFeaturePlacement[];
	  }
	| {
			type: 'button';
			label: string;
			icon?: string;
			tooltip?: string;
			color?: string;
			/** primary 主色填充，secondary 灰色填充（默认），outline 描边，text 文本 */
			variant?: 'primary' | 'outline' | 'text' | 'secondary';
			size?: 'mini' | 'small' | 'medium' | 'large';
			shape?: 'square' | 'circle' | 'round';
			disabled?: boolean;
			/** 原生安全链接；与 action 同时提供时 href 优先 */
			href?: string;
			width?: number;
			action?: ExtraFeatureAction;
			placement?: ExtraFeaturePlacement[];
	  }
	| {
			type: 'divider';
			/** 显示在间隔线中间的可选文本（≤200 字符） */
			text?: string;
			tooltip?: string;
			placement?: ExtraFeaturePlacement[];
	  }
	| {
			type: 'row';
			justify?: 'flex-start' | 'center' | 'flex-end' | 'space-between';
			gap?: number;
			tooltip?: string;
			children: Exclude<SearchExtraFeature, { type: 'row' | 'divider' }>[];
			placement?: ExtraFeaturePlacement[];
	  };

/** 题库级附加数据 */
export interface SearchInformationExtra {
	/** 只读控件区 */
	features?: SearchExtraFeature[];
	/** 预留扩展 */
	[key: string]: unknown;
}

/**
 * 自定义 OpenAI 兼容格式题库配置
 */
export interface OpenAIAnswererConfig {
	/** 是否启用自定义 OpenAI 兼容题库 */
	enabled?: boolean;
	/** 题库显示名称，默认 'OpenAI 智能题库' */
	name?: string;
	/**
	 * OpenAI 兼容接口地址
	 * 支持 Base URL（如 https://api.openai.com/v1）或完整端点（如 https://api.deepseek.com/v1/chat/completions）
	 */
	apiUrl: string;
	/** API Key（本地 Ollama / vLLM 等免鉴权端点可留空） */
	apiKey?: string;
	/** 模型名称，如 gpt-4o-mini / deepseek-chat / qwen-plus */
	model: string;
	/**
	 * 自定义最大输入字数（字符数）：
	 * 发送给 API 前对「题目 + 选项」进行总字数限制，超长自动截断；0 或不填表示不限制
	 */
	maxInputChars?: number;
	/**
	 * 自定义最大输出字数（字符数）：
	 * 同时注入系统提示词约束、自动推算 max_tokens 并对返回答案执行安全字数截断；0 或不填表示不限制
	 */
	maxOutputChars?: number;
	/**
	 * 显式指定 OpenAI 请求体中的 max_tokens（可选；0 或未设置时根据题型与 maxOutputChars 智能折算）
	 */
	maxTokens?: number;
	/** 高并发遇到 429/502/503 等瞬时限流或网络抖动时的自动重试次数，默认 2 */
	maxRetries?: number;
	/** 采样温度，默认 0.1 */
	temperature?: number;
	/** 自定义附加系统提示词（可选） */
	systemPrompt?: string;
	/** 是否启用多模态图片题识别（开启图片题优化且含 env.images 时传入 image_url），默认 true */
	enableVision?: boolean;
	/** 请求模式，默认 GM_xmlhttpRequest */
	requestType?: 'fetch' | 'GM_xmlhttpRequest';
	/** 自定义附加请求头（可选） */
	headers?: Record<string, string>;
}

/**
 * 题库配置器
 */
export interface AnswererWrapper {
	/** 题库协议提供方：custom 为传统自定义 HTTP 接口，openai 为内置 OpenAI 兼容协议 */
	provider?: 'custom' | 'openai';
	/** 内置 OpenAI 兼容题库配置（provider === 'openai' 时生效） */
	openai?: OpenAIAnswererConfig;
	/** 答题器请求路径 */
	url: string;
	/** 题库名字 */
	name: string;
	/** 题库网址 */
	homepage?: string;
	/** 题库图标：emoji/短文本（≤8 字符）或 HTTP/HTTPS 图片 URL，统一显示为 16×16 */
	icon?: string;
	/** 请求数据 */
	data?: Record<string, any>;
	/** 请求方法 */
	method: 'post' | 'get';
	/**
	 * 定义 handler 中的参数类型
	 * @deprecated 该字段已废弃，使用 responseType 替代
	 */
	contentType?: 'json' | 'text';
	/** 定义 handler 中的参数类型 */
	responseType?: 'json' | 'text';
	/** 请求模式 */
	type: 'fetch' | 'GM_xmlhttpRequest';
	/** 附带请求头 */
	headers: Record<string, string>;
	/**
	 * 此选项是个字符串， 使用 [Function(string)](https://developer.mozilla.org/zh-CN/docs/Web/JavaScript/Reference/Global_Objects/Function) 构造方法进行解析生成方法
	 */
	handler: string;
	/** 只读控件 GUI 地址；必须为与 url 同源的 HTTP/HTTPS 绝对地址，支持上下文占位符 */
	gui?: string;
}
