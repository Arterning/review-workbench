package api

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

type modelMessage struct {
	Role       string     `json:"role"`
	Content    string     `json:"content"`
	ToolCalls  []toolCall `json:"tool_calls,omitempty"`
	ToolCallID string     `json:"tool_call_id,omitempty"`
}
type toolCall struct {
	Index    int    `json:"index,omitempty"`
	ID       string `json:"id"`
	Type     string `json:"type"`
	Function struct {
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	} `json:"function"`
}
type modelHTTPError struct{ status int }

func (e modelHTTPError) Error() string { return fmt.Sprintf("模型服务返回 HTTP %d", e.status) }

func modelRequest(ctx context.Context, s AIModelSettings, messages []modelMessage, tools []any, stream bool, onText func(string)) (modelMessage, error) {
	result := modelMessage{Role: "assistant"}
	if s.BaseURL == "" || s.Model == "" {
		return result, errors.New("请先在设置中配置 AI 模型服务")
	}
	payload := map[string]any{"model": s.Model, "messages": messages, "stream": stream}
	if len(tools) > 0 {
		payload["tools"] = tools
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return result, err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", strings.TrimRight(s.BaseURL, "/")+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return result, errors.New("模型服务地址无效")
	}
	req.Header.Set("Content-Type", "application/json")
	if s.APIKey != "" {
		req.Header.Set("Authorization", "Bearer "+s.APIKey)
	}
	client := http.Client{Timeout: 3 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return result, errors.New("模型连接失败或请求已停止")
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return result, modelHTTPError{res.StatusCode}
	}
	type chunk struct {
		Choices []struct {
			Delta        modelMessage
			Message      modelMessage
			FinishReason string `json:"finish_reason"`
		}
		Error json.RawMessage
	}
	if !stream || strings.Contains(res.Header.Get("Content-Type"), "application/json") {
		var response chunk
		if err = json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&response); err != nil || len(response.Choices) == 0 || (len(response.Error) > 0 && string(response.Error) != "null") {
			return result, errors.New("模型返回格式无效")
		}
		result = response.Choices[0].Message
		onText(result.Content)
		return result, nil
	}
	scanner := bufio.NewScanner(res.Body)
	scanner.Buffer(nil, 2<<20)
	calls := map[int]*toolCall{}
	finished := false
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		data := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if data == "[DONE]" {
			finished = true
			break
		}
		var response chunk
		if json.Unmarshal([]byte(data), &response) != nil || (len(response.Error) > 0 && string(response.Error) != "null") {
			return result, errors.New("模型流式响应异常")
		}
		if len(response.Choices) == 0 {
			continue
		}
		choice := response.Choices[0]
		delta := choice.Delta
		result.Content += delta.Content
		if len(result.Content) > 1<<20 {
			return result, errors.New("模型输出过长")
		}
		if delta.Content != "" {
			onText(delta.Content)
		}
		for _, part := range delta.ToolCalls {
			if part.Index < 0 || part.Index >= 12 {
				return result, errors.New("工具调用数量超过限制")
			}
			call := calls[part.Index]
			if call == nil {
				call = &toolCall{Index: part.Index, Type: "function"}
				calls[part.Index] = call
			}
			call.ID += part.ID
			call.Function.Name += part.Function.Name
			call.Function.Arguments += part.Function.Arguments
		}
		if choice.FinishReason != "" {
			finished = true
		}
	}
	for i := 0; i < len(calls); i++ {
		if calls[i] == nil {
			return result, errors.New("模型工具调用序号异常")
		}
		calls[i].Index = 0
		result.ToolCalls = append(result.ToolCalls, *calls[i])
	}
	if scanner.Err() != nil || !finished {
		return result, errors.New("模型响应中断")
	}
	return result, nil
}
