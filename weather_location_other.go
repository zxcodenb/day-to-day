//go:build !darwin || ios

package main

import (
	"context"

	"github.com/egoist/mygo/plugins/location"
)

func currentWeatherCoordinates(ctx context.Context) (WeatherCoordinates, error) {
	fix, err := location.Current(ctx)
	return WeatherCoordinates{Latitude: fix.Latitude, Longitude: fix.Longitude}, err
}
