package main

import (
	"context"
	"errors"
	"math"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo"
)

func TestWeatherLocationCoordinates(t *testing.T) {
	for _, coordinates := range []WeatherCoordinates{{0, 0}, {28.65, 115.90}, {-90, -180}, {90, 180}} {
		got, err := resolveWeatherLocation(context.Background(), func(ctx context.Context) (WeatherCoordinates, error) {
			deadline, ok := ctx.Deadline()
			if !ok || time.Until(deadline) > 15*time.Second {
				t.Fatal("native location request has no bounded deadline")
			}
			return coordinates, nil
		})
		if err != nil || got != coordinates {
			t.Fatalf("got %v, %v; want %v", got, err, coordinates)
		}
	}
	for _, coordinates := range []WeatherCoordinates{{91, 0}, {0, -181}, {math.NaN(), 0}, {0, math.Inf(1)}} {
		_, err := resolveWeatherLocation(context.Background(), func(context.Context) (WeatherCoordinates, error) {
			return coordinates, nil
		})
		if err == nil || !strings.Contains(err.Error(), "无效位置") {
			t.Fatalf("invalid coordinates %v: got %v", coordinates, err)
		}
	}
}

func TestWeatherLocationFailures(t *testing.T) {
	for _, test := range []struct {
		err     error
		message string
	}{
		{&mygo.NativeError{Code: "Denied"}, "定位权限未开启"},
		{&mygo.NativeError{Code: "Disabled"}, "系统定位服务未开启"},
		{&mygo.NativeError{Code: "Failed", Message: "internal native failure"}, "定位失败"},
		{errors.ErrUnsupported, "不支持定位"},
		{errors.New("native transport error"), "定位失败"},
	} {
		_, err := resolveWeatherLocation(context.Background(), func(context.Context) (WeatherCoordinates, error) {
			return WeatherCoordinates{}, test.err
		})
		if err == nil || !strings.Contains(err.Error(), test.message) || !strings.Contains(err.Error(), "搜索城市") {
			t.Fatalf("%v: got %v; want %q with city search", test.err, err, test.message)
		}
	}
}

func TestWeatherLocationStopsWaiting(t *testing.T) {
	t.Run("timeout", func(t *testing.T) {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Millisecond)
		defer cancel()
		_, err := resolveWeatherLocation(ctx, func(ctx context.Context) (WeatherCoordinates, error) {
			<-ctx.Done()
			return WeatherCoordinates{}, ctx.Err()
		})
		if err == nil || !strings.Contains(err.Error(), "定位超时") {
			t.Fatalf("got %v; want location timeout", err)
		}
	})
	t.Run("canceled", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		_, err := resolveWeatherLocation(ctx, func(ctx context.Context) (WeatherCoordinates, error) {
			return WeatherCoordinates{}, ctx.Err()
		})
		if err == nil || !strings.Contains(err.Error(), "定位已取消") {
			t.Fatalf("got %v; want canceled location", err)
		}
	})
}
