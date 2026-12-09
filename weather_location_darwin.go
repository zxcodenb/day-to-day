//go:build darwin && !ios

package main

import (
	"context"
	"sync"

	"github.com/ebitengine/purego"
	"github.com/ebitengine/purego/objc"
	"github.com/egoist/mygo"
)

type weatherLocationResult struct {
	coordinates WeatherCoordinates
	err         error
}

type weatherLocationRequest struct {
	result    chan weatherLocationResult
	requested bool
	finished  bool
}

// Core Location invokes its delegate on the main run loop. All access to this
// map, including cancellation and native object cleanup, stays on that thread.
var weatherLocationRequests = map[objc.ID]*weatherLocationRequest{}

var weatherLocationDelegate = sync.OnceValues(func() (objc.Class, error) {
	if _, err := purego.Dlopen("/System/Library/Frameworks/CoreLocation.framework/CoreLocation", purego.RTLD_NOW|purego.RTLD_GLOBAL); err != nil {
		return 0, err
	}
	return objc.RegisterClass("DayToDayWeatherLocationDelegate", objc.GetClass("NSObject"),
		[]*objc.Protocol{objc.GetProtocol("CLLocationManagerDelegate")}, nil, []objc.MethodDef{
			{Cmd: objc.RegisterName("locationManagerDidChangeAuthorization:"), Fn: func(self objc.ID, _ objc.SEL, manager objc.ID) {
				if request := weatherLocationRequests[self]; request != nil {
					request.authorize(manager)
				}
			}},
			{Cmd: objc.RegisterName("locationManager:didUpdateLocations:"), Fn: func(self objc.ID, _ objc.SEL, manager, locations objc.ID) {
				request := weatherLocationRequests[self]
				if request == nil {
					return
				}
				if fix := locations.Send(objc.RegisterName("lastObject")); fix != 0 {
					coordinates := objc.Send[WeatherCoordinates](fix, objc.RegisterName("coordinate"))
					request.finish(weatherLocationResult{coordinates: coordinates})
				}
			}},
			{Cmd: objc.RegisterName("locationManager:didFailWithError:"), Fn: func(self objc.ID, _ objc.SEL, manager, failure objc.ID) {
				if request := weatherLocationRequests[self]; request != nil {
					code := "Failed"
					if failure.Send(objc.RegisterName("code")) == 1 {
						code = "Denied"
					}
					request.finish(weatherLocationResult{err: &mygo.NativeError{Code: code}})
				}
			}},
		})
})

func (r *weatherLocationRequest) finish(result weatherLocationResult) {
	if !r.finished {
		r.finished = true
		r.result <- result
	}
}

func (r *weatherLocationRequest) authorize(manager objc.ID) {
	if r.finished {
		return
	}
	switch manager.Send(objc.RegisterName("authorizationStatus")) {
	case 1, 2: // restricted, denied
		r.finish(weatherLocationResult{err: &mygo.NativeError{Code: "Denied"}})
	case 3, 4: // always, when in use
		if !r.requested {
			r.requested = true
			manager.Send(objc.RegisterName("requestLocation"))
		}
	}
}

func currentWeatherCoordinates(ctx context.Context) (WeatherCoordinates, error) {
	if err := ctx.Err(); err != nil {
		return WeatherCoordinates{}, err
	}
	request := &weatherLocationRequest{result: make(chan weatherLocationResult, 1)}
	var manager, delegate objc.ID
	mygo.RunOnMain(func() {
		class, err := weatherLocationDelegate()
		if err != nil {
			request.finish(weatherLocationResult{err: err})
			return
		}
		managerClass := objc.ID(objc.GetClass("CLLocationManager"))
		if !objc.Send[bool](managerClass, objc.RegisterName("locationServicesEnabled")) {
			request.finish(weatherLocationResult{err: &mygo.NativeError{Code: "Disabled"}})
			return
		}
		delegate = objc.ID(class).Send(objc.RegisterName("new"))
		manager = managerClass.Send(objc.RegisterName("new"))
		weatherLocationRequests[delegate] = request
		manager.Send(objc.RegisterName("setDelegate:"), delegate)
		manager.Send(objc.RegisterName("setDesiredAccuracy:"), float64(1000))
		if manager.Send(objc.RegisterName("authorizationStatus")) == 0 {
			manager.Send(objc.RegisterName("requestWhenInUseAuthorization"))
		} else {
			request.authorize(manager)
		}
	})
	defer mygo.RunOnMain(func() {
		if manager != 0 {
			manager.Send(objc.RegisterName("setDelegate:"), objc.ID(0))
			manager.Send(objc.RegisterName("stopUpdatingLocation"))
			manager.Send(objc.RegisterName("release"))
			delete(weatherLocationRequests, delegate)
			delegate.Send(objc.RegisterName("release"))
		}
	})
	select {
	case result := <-request.result:
		return result.coordinates, result.err
	case <-ctx.Done():
		return WeatherCoordinates{}, ctx.Err()
	}
}
