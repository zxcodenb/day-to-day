package main

import (
	"context"
	"errors"
	"math"
	"time"

	"github.com/egoist/mygo"
)

func resolveWeatherLocation(ctx context.Context, current func(context.Context) (WeatherCoordinates, error)) (WeatherCoordinates, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	coordinates, err := current(ctx)
	if err != nil {
		message := "定位失败，请重试或搜索城市"
		var nativeError *mygo.NativeError
		switch {
		case errors.Is(err, context.DeadlineExceeded):
			message = "定位超时，请重试或搜索城市"
		case errors.Is(err, context.Canceled):
			message = "定位已取消，请重试"
		case errors.Is(err, errors.ErrUnsupported):
			message = "当前环境不支持定位，请搜索城市"
		case errors.As(err, &nativeError):
			switch nativeError.Code {
			case "Denied":
				message = "定位权限未开启，请在系统设置中允许定位，或搜索城市"
			case "Disabled":
				message = "系统定位服务未开启，请开启定位或搜索城市"
			}
		}
		return WeatherCoordinates{}, errors.New(message)
	}
	if math.IsNaN(coordinates.Latitude) || math.IsNaN(coordinates.Longitude) ||
		math.Abs(coordinates.Latitude) > 90 || math.Abs(coordinates.Longitude) > 180 {
		return WeatherCoordinates{}, errors.New("定位服务返回了无效位置")
	}
	return coordinates, nil
}
